// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Pure lookup logic: matches text against org metadata and decides which of the
// three translation places owns it. No chrome.* or network calls here, so it can
// be unit tested in Node.

import { flowTexts } from './reportFlows.js';
import { namespaceOf, inNamespace, plainName, withPlainNames } from './ownNamespace.js';

export { namespaceOf };

export const SOURCE = {
  CUSTOM_LABEL: 'Custom Labels',
  RENAME_TABS: 'Rename Tabs and Labels',
  WORKBENCH: 'Translation Workbench',
  BOT_BUILDER: 'Einstein Bot Builder',
  OVERRIDE: 'Workbench Override (package)',
  DATA: 'Data Translation (record data)',
  CUSTOM_OBJECT: 'Custom translation object',
  NOT_TRANSLATABLE: 'Admin work required to translate',
  SALESFORCE: 'Owned by Salesforce',
  CONTEXT: 'Page context',
};

const CONFIDENCE_RANK = { confirmed: 0, exact: 1, partial: 2, context: 3 };
const SOURCE_RANK = {
  [SOURCE.CUSTOM_LABEL]: 0,
  [SOURCE.DATA]: 1,
  [SOURCE.CUSTOM_OBJECT]: 1,
  [SOURCE.RENAME_TABS]: 2,
  [SOURCE.OVERRIDE]: 3,
  [SOURCE.WORKBENCH]: 4,
  [SOURCE.BOT_BUILDER]: 4,
  [SOURCE.NOT_TRANSLATABLE]: 5,
  [SOURCE.SALESFORCE]: 5,
  [SOURCE.CONTEXT]: 6,
};
const MAX_PARTIAL = 3;

export const SETUP = {
  customLabels: '/lightning/setup/ExternalStrings/home',
  customLabel: (id) => `/lightning/setup/ExternalStrings/page?address=${encodeURIComponent('/' + id)}`,
  renameTabs: '/lightning/setup/RenameTab/home',
  workbench: '/lightning/setup/LabelWorkbenchTranslate/home',
  override: '/lightning/setup/LabelWorkbenchOverride/home',
  companyInfo: '/lightning/setup/CompanyProfileInfo/home',
  record: (o, id) => `/lightning/r/${o}/${id}/view`,
  objectDetails: (o) => `/lightning/setup/ObjectManager/${o}/Details/view`,
  objectFields: (o) => `/lightning/setup/ObjectManager/${o}/FieldsAndRelationships/view`,
  appManager: '/lightning/setup/NavigationMenus/home',
  pipelineInspection: '/lightning/setup/PipelineInspectionSettings/home',
  // Setup → Identity Verification → Identity Verification Process Field (issue #26).
  verificationFields: '/lightning/setup/IdentityVerificationProcFld/home',
};

// Button text for a card's page link: names the page it opens.
const PAGE_NAMES = [
  [/^\/lightning\/setup\/ExternalStrings\/page/, 'Open custom label'],
  [/^\/lightning\/setup\/ExternalStrings\/home/, 'Open Custom Labels'],
  [/^\/lightning\/setup\/RenameTab\//, 'Open Rename Tabs and Labels'],
  [/^\/lightning\/setup\/LabelWorkbenchTranslate\//, 'Open Translation Workbench'],
  [/^\/lightning\/setup\/LabelWorkbenchOverride\//, 'Open Workbench Override'],
  [/^\/lightning\/setup\/CompanyProfileInfo\//, 'Open Company Information'],
  [/^\/lightning\/setup\/ObjectManager\//, 'Open Object Manager'],
  [/^\/lightning\/setup\/NavigationMenus\//, 'Open App Manager'],
  [/^\/lightning\/setup\/CustomTabs\//, 'Open Tabs'],
  [/^\/lightning\/setup\/Flows\//, 'Open Flows'],
  [/^\/lightning\/setup\/PipelineInspectionSettings\//, 'Open Pipeline Inspection Setup'],
  [/^\/lightning\/setup\/IdentityVerificationProcFld\//, 'Open Identity Verification Process Fields'],
  [/^\/lightning\/r\/[^/]+\/[^/]+\/related\//, 'Open related list'],
  [/^\/lightning\/r\//, 'Open record'],
];

/**
 * Text of a card's page link, or null for no link. "Go to translation" already opens the same screen, so a card
 * with one has no second link, except a custom label: its own page shows the master text and every translation.
 * An "Owned by Salesforce" card has none: admins cannot change that text, so a page to open only confuses.
 */
export function pageLinkText(r) {
  if (!r.url || r.source === SOURCE.SALESFORCE || (r.goto && r.goto.page !== 'label')) return null;
  return PAGE_NAMES.find(([re]) => re.test(r.url))?.[1] || null;
}

// ---------- "Go to translation" URLs ----------

/**
 * A Workbench target whose rows and tree node are also looked for without the org's own namespace (issue #116): the
 * API name has it, a page may show the name without it. An org without a namespace: the target as it is.
 */
export function withOwnNames(goto) {
  const { ownNamespace: own, ...rest } = goto;
  if (!own) return rest;
  const parents = rest.parents?.length ? rest.parents : rest.parent ? [rest.parent] : [];
  return { ...rest, rows: withPlainNames(rest.rows || [], own), ...(parents.length ? { parents: withPlainNames(parents, own) } : {}) };
}

/** Page to open plus what autofill.js should auto-fill there. Pure, so it is unit tested. */
export function buildGotoUrl(goto, lang, orgDefault) {
  if (goto.page === 'label') {
    // Same language as the label itself (e.g. English for an English label): that is the master
    // Value, not a translation. Open the label so it can be edited. Package labels keep the override path.
    if (lang && lang === goto.masterLanguage && !goto.namespace) return { path: SETUP.customLabel(goto.labelId), autofill: null, masterEdit: true };
    const existingId = lang && goto.existing?.[lang];
    if (existingId) return { path: DEEP.labelEditTranslation(existingId), autofill: { page: 'labelEdit', lang } };
    return { path: DEEP.labelNewTranslation(goto.labelId), autofill: { page: 'labelNew', lang: lang && lang !== goto.masterLanguage ? lang : null } };
  }
  if (goto.page === 'rename') {
    const l = lang || orgDefault || 'en_US';
    // Standard objects open their Edit page directly. Custom objects only appear in a
    // non-default language, so start from the list and let autofill.js click Edit.
    if (goto.object && !goto.custom) {
      // Object names: Step 1 marks the Singular or Plural input (bug: Plural was never marked).
      return {
        path: DEEP.renameEdit(goto.object, l),
        autofill: goto.fieldLabel
          ? { page: 'renameStage', lang: l, fieldLabel: goto.fieldLabel, fieldName: goto.fieldName || null, candidates: renameFieldCandidates(goto.fieldLabel, goto.fieldName, goto.renameKey, goto.shownLabels) }
          : { page: 'renameStage', lang: l, fieldLabel: null, plural: !!goto.plural },
      };
    }
    const candidates = goto.fieldLabel ? { candidates: renameFieldCandidates(goto.fieldLabel, goto.fieldName) } : {};
    const recordName = goto.recordName ? { recordName: true, recordNameLabel: goto.recordNameLabel || null } : {};
    return { path: SETUP.renameTabs, autofill: { page: 'renameHome', lang: l, tabLabel: goto.tabLabel, fieldLabel: goto.fieldLabel || null, fieldName: goto.fieldName || null, plural: !!goto.plural, ...candidates, ...recordName } };
  }
  if (goto.page === 'workbench' || goto.page === 'override') {
    return { path: goto.page === 'override' ? SETUP.override : SETUP.workbench, autofill: { ...withOwnNames(goto), page: 'workbench', lang: lang || null } };
  }
  // A bot's text (#140): the dialog's Dialog Translations tab in the bot builder; autofill.js picks the language there.
  if (goto.page === 'botTranslations') {
    const translation = (lang && goto.translations?.[lang]) || null;
    return { path: botTranslationsPath(goto), autofill: { page: 'botTranslations', kind: goto.kind || 'bot', lang: lang || null, rowIndex: goto.rowIndex, rowCount: goto.rowCount || null, rowType: goto.rowType, text: goto.text, translation, dialogId: goto.dialogId } };
  }
  if (goto.page === 'dataTranslation') {
    return { path: SETUP.record(goto.object, goto.recordId), autofill: { page: 'dataTranslation', lang: lang || null, object: goto.object || null } };
  }
  return null;
}

/**
 * Texts to look for in the first column of Rename Tabs Step 2, best first. That column shows the
 * Salesforce master label, which differs from a renamed describe label (e.g. Account.BillingAddress
 * is "Billing Address/Main Address" in the describe, "Billing Address" on Step 2). `shownLabels`: the labels
 * a page shows for the field (stepTwoLabels), first: Step 2 has a "Phone" row and an "Account Phone" row.
 */
export function renameFieldCandidates(fieldLabel, fieldName, renameKey = null, shownLabels = []) {
  const out = [...(shownLabels || []), fieldLabel, fieldName];
  // The report's renamed fields (issue #83) also have Rename Tabs and Labels' own key: account_number → account number.
  if (renameKey) out.push(String(renameKey).replace(/_/g, ' '));
  for (const part of String(fieldLabel || '').split('/')) out.push(part);
  // API name as words: BillingAddress → Billing Address, AccountId → Account Id → Account.
  const words = String(fieldName || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  out.push(words);
  if (/ Id$/.test(words)) out.push(words.slice(0, -3));
  return [...new Set(out.map((s) => String(s || '').trim()).filter(Boolean))];
}

// ---------- text matching ----------

function normalizeText(s) {
  return s
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // zero-width spaces (seen in real Path guidance)
    .replace(/[\s ]+/g, ' ')
    .trim()
    .replace(/^[*\s]+/, '') // required-field asterisk
    .replace(/[\s:*]+$/, '') // trailing colon / asterisk
    .toLowerCase();
}

// One lookup compares its text with every text of the org, and "Check this page" runs up to 500 lookups, so each
// text's normalised form is kept (issue #117). It depends on the text alone: org data read again needs no reset.
// Two maps bound the memory: when the first is full it becomes the second, and what the old second held goes.
const KEEP_CHARS = 16_000_000; // per map; 50,000 labels of 150 characters take about that much
const ENTRY_CHARS = 16; // what an entry takes besides its texts, about
let kept = new Map();
let keptBefore = new Map();
let keptChars = 0;

/** A text as it is compared: one form for case, width, spaces, and the marks around a label (counts: pageText). */
export function normalize(s) {
  const text = String(s ?? '');
  const known = kept.get(text) ?? keptBefore.get(text);
  if (known !== undefined) return known;
  const out = normalizeText(text);
  const chars = 2 * text.length + ENTRY_CHARS;
  if (keptChars + chars > KEEP_CHARS) {
    keptBefore = kept;
    kept = new Map();
    keptChars = 0;
  }
  kept.set(text, out);
  keptChars += chars;
  return out;
}

/** A page text without the count a page puts after a card title: "Demo Gadgets (0)", "Cases (10+)". */
export function dropCount(text) {
  return String(text ?? '').replace(/\s*[(（][\d０-９]+[+＋]?[)）](?=[\s:*：＊\u200B-\u200D\uFEFF]*$)/, '');
}

/**
 * The text to look up. A number in brackets at its end is a list count, unless a text of the org ends with it too
 * ("Revenue (2024)" is not "Revenue (2023)", issue #127). `sources` is the org data: any nesting of arrays and objects.
 */
export function pageText(text, sources) {
  const bare = dropCount(text);
  if (bare === String(text ?? '')) return text;
  const whole = normalize(text);
  const seen = new Set();
  const has = (v) => {
    // Rich text (path guidance, prompts) is compared line by line, as it is matched.
    if (typeof v === 'string') return /[)）]/.test(v) && (/[<\n]/.test(v) ? htmlLines(v) : [v]).some((line) => normalize(line) === whole);
    if (!v || typeof v !== 'object' || seen.has(v)) return false;
    seen.add(v);
    return (v instanceof Map || v instanceof Set ? [...v.values()] : Object.values(v)).some(has);
  };
  return has(sources) ? text : bare;
}

/** Returns 'exact', 'partial' or null. `needle` must already be normalized. */
export function matchType(needle, candidate) {
  const c = normalize(candidate);
  if (!c || !needle) return null;
  if (c === needle) return 'exact';
  // A short highlight ("old") only matches whole words: inside other words ("gold") it is noise (R-02).
  if (needle.length >= 3 && (needle.length >= 5 ? c.includes(needle) : wordContains(c, needle))) return 'partial';
  // Selected text contains the candidate, e.g. "Edit Industry" contains "Industry". 4 characters or more, so "New"
  // is not found; Chinese and Japanese words are often 2 or 3 characters (客户, 取引先), so 2 there (issue #115).
  // includes() first: it is quick, and nearly every candidate stops there.
  if (c.length / needle.length >= 0.4 && needle.includes(c) && c.length >= (HAN_KANA.test(c) ? 2 : 4) && wordContains(needle, c)) return 'partial';
  return null;
}

/**
 * The Ids of the custom labels whose own value matches, exact matches first: when there are too many to read all
 * their translations (sfApi.js loadLabelTranslations), those are read. `needle` must already be normalized.
 */
export function matchingLabelIds(needle, labels) {
  const exact = [];
  const partial = [];
  for (const l of labels || []) {
    const mt = matchType(needle, l.Value);
    if (mt) (mt === 'exact' ? exact : partial).push(l.Id);
  }
  return [...exact, ...partial];
}

// A custom label whose value is a URL or path ("/lightning/page/home") is a setting, not page text: only an
// exact match counts (C-05: it ranked first among Home's similar texts).
const URL_VALUE = /^(\/|https?:\/\/)/i;
function labelMatch(needle, value) {
  const mt = matchType(needle, value);
  return mt === 'partial' && URL_VALUE.test(String(value ?? '').trim()) ? null : mt;
}

// Chinese, Japanese and Thai are written with no spaces between words. A Chinese or Japanese label matches anywhere
// in a text. A Thai one must start and end where a word does: "งาน" (task) is not in "รายงาน" (report) (issue #115).
const HAN_KANA = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const THAI = /\p{Script=Thai}/u;
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const thaiWords = new Intl.Segmenter('th', { granularity: 'word' });
// normalize() splits the vowel sara am (U+0E33) in two, and the word splitter knows it only whole.
const joinSaraAm = (s) => s.replaceAll('\u0E4D\u0E32', '\u0E33');

function wordContains(haystack, word) {
  if (HAN_KANA.test(word)) return haystack.includes(word);
  const thai = THAI.test(word);
  const text = thai ? joinSaraAm(haystack) : haystack;
  const find = thai ? joinSaraAm(word) : word;
  let edges = null; // where Thai words start and end, read only when the text holds the label
  // A letter of a script without spaces next to a Latin word ends it: "Accountの編集".
  const inWord = (ch) => /[\p{L}\p{M}\p{N}]/u.test(ch) && !NO_SPACES.test(ch);
  // Every occurrence: "gold old" holds the word "old" at its second one.
  for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + 1)) {
    const end = i + find.length;
    if (thai) {
      edges ||= new Set([...Array.from(thaiWords.segment(text), (s) => s.index), text.length]);
      if (edges.has(i) && edges.has(end)) return true;
    } else if (!inWord(text[i - 1] || ' ') && !inWord(text[end] || ' ')) return true;
  }
  return false;
}

// ---------- page context ----------

export function parseSelectionName(s) {
  const m = /^sfdc:([A-Za-z]+)\.(.+)$/.exec(String(s || ''));
  if (!m) return null;
  const parts = m[2].split('.');
  return { kind: m[1], object: parts.length > 1 ? parts[0] : null, name: parts[parts.length - 1], raw: s };
}

const OBJECT_URL_PATTERNS = [
  /\/lightning\/[ro]\/([A-Za-z0-9_]+)\//,
  /\/lightning\/setup\/ObjectManager\/([A-Za-z0-9_]+)\//,
];

// A record Id is 15 or 18 letters and digits, with two digits or more. Object names that long (ServiceAppointment,
// ProductCategory) hold none, or one (Product2History) (issue #103).
const RECORD_ID = /^(?=.*\d.*\d)([a-zA-Z0-9]{15}|[a-zA-Z0-9]{18})$/;

/** Object API names relevant to the click, most specific first. */
export function contextObjects(urls, hints = {}) {
  const out = [];
  const push = (o) => {
    if (o && /^[A-Za-z][A-Za-z0-9_]*$/.test(o) && !RECORD_ID.test(o) && !out.includes(o)) out.push(o);
  };
  for (const sn of hints.selectionNames || []) push(parseSelectionName(sn)?.object);
  for (const o of hints.objectApiNames || []) push(o);
  for (const url of urls.filter(Boolean)) {
    for (const re of OBJECT_URL_PATTERNS) push(re.exec(url)?.[1]);
    // The Forecasts page (/lightning/page/forecasting?c__forecastingTypeId=…) shows opportunities and their
    // Forecast Category values, so the Opportunity describe is read there (issue #137).
    if (/\/lightning\/page\/forecasting\b/.test(url)) push('Opportunity');
  }
  // FeedItem (feed actions) and Global (global actions) are not the page's objects.
  return out.filter((o) => !['home', 'FeedItem', 'Global'].includes(o)).slice(0, 3);
}

/**
 * The object a dialog title names ("Add Opportunity Team Members" → OpportunityTeamMember): the object whose
 * plural or singular label is the longest whole-word part of the title. Null when none is.
 * A picklist inside a dialog opens its options in a popup outside the dialog (Add Opportunity Team
 * Members: a[role=option] < div[data-aura-class=uiPopupTarget], nothing names the object), so the title does.
 * A New form for a record type ends with the record type after a colon ("New Lead: Account Lead"; French
 * "Créer : Piste : Account Lead", checked live): a label found only in that last part is skipped first,
 * so a record type name never names the object (issue #93: "Account" there picked an object labeled Account).
 * Chinese, Japanese and Thai titles have no spaces between words: wordContains finds their labels.
 * On a tie the standard or custom object wins over a Data Cloud object with the same label (one can be
 * labeled "Account").
 */
const DATA_CLOUD = /__(dlm|dll|dmo)$/;
export function objectFromTitle(title, objects = []) {
  const words = (s) => normalize(dropCount(s)).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const has = (text, n) => wordContains(text, n);
  const parts = String(title ?? '').normalize('NFKC').split(':');
  const whole = ` ${words(parts.join(' '))} `;
  const head = ` ${words(parts.slice(0, -1).join(' '))} `;
  const last = ` ${words(parts[parts.length - 1])} `;
  const pick = (skipRecordType) => {
    let best = null;
    let bestLen = 0;
    for (const o of objects || []) {
      for (const l of [o.labelPlural, o.label]) {
        const n = words(l);
        if (!n || !has(whole, n)) continue;
        if (skipRecordType && has(last, n) && !has(head, n)) continue;
        const tieWin = n.length === bestLen && best && DATA_CLOUD.test(best.name) && !DATA_CLOUD.test(o.name);
        if (n.length > bestLen || tieWin) {
          best = o;
          bestLen = n.length;
        }
      }
    }
    return best?.name || null;
  };
  return (parts.length > 1 && pick(true)) || pick(false);
}

/** Turns raw tag names from the clicked element's path into named UI areas. */
export function detectAreas(hints = {}) {
  const tags = hints.tags || [];
  const has = (re) => tags.some((t) => re.test(t));
  const areas = new Set();
  if (has(/^one-app-nav-bar/)) areas.add('navTab');
  // The app name left of the nav items (h1.appName inside one-appnav, outside one-app-nav-bar).
  else if (has(/^one-appnav$/)) areas.add('appName');
  // community_layout-section is a site page's own grid, around everything on an LWR site page (issue #94).
  if (has(/^(?!community_).*layout-section$/) && !has(/layout-item$/)) areas.add('layoutSection');
  // Aura record layout (Event Details, checked live): span < button < h3.slds-section__title < legend <
  // fieldset[data-aura-class="forcePageBlockSection ..."] < div.forcePageBlock. Fields are forcePageBlockItem.
  const aura = hints.auraClasses || [];
  const inAuraField = aura.includes('forcePageBlockItem') || (hints.selectionNames || []).some((s) => s.startsWith('sfdc:RecordField.'));
  if (aura.includes('forcePageBlockSection') && has(/^(h[1-6]|legend)$/) && !inAuraField) areas.add('layoutSection');
  if (has(/^(flowruntime-|lightning-flow)/)) areas.add('flow');
  // A tab's own label, not anything inside its content (bug: a field section inside the
  // Details tab was reported as "Lightning page tab label").
  // A role=tab must be in a page tab bar (lightning-tab-bar) that is nearer than any tab panel: the Chatter
  // publisher's own Post/Poll tabs (Aura div[role=tablist]) inside a page's Chatter tab are not tab labels
  // (checked live: a[role=tab] < ... < flexipage-tab2[role=tabpanel] < lightning-tabset, no tab bar).
  const tabBarAt = tags.indexOf('lightning-tab-bar');
  const tabPanelAt = tags.findIndex((t) => /^flexipage-tab\d*$/.test(t));
  const onPageTabBar = tabBarAt >= 0 && (tabPanelAt < 0 || tabBarAt < tabPanelAt);
  if (hints.tabRole ? hints.tabRole === 'tab' && onPageTabBar : has(/^(flexipage-tab|lightning-tab-bar)/)) {
    areas.add('lightningPageTab');
  }
  // Dynamic Forms field section header (not a field inside it).
  if (has(/^flexipage-field-section/) && !has(/^(flexipage-field$|record_flexipage-record-field)/)) areas.add('fieldSection');
  // A related list's title bar only; rows and cells inside the list are record data or child fields
  // (bug: a role name in Opportunity Team got the "Related list title" card).
  // hints.listHeader is null/undefined from older content.js: keep the old behaviour then.
  if (has(/^(lst-related-list|force-related-list)/)) areas.add(hints.listHeader === false ? 'relatedListRow' : 'relatedList');
  // Record highlights panel (records-highlights2): the object name above the record name, or the record name.
  // A field (label or value) in the highlights panel is 'highlightsField' ("Account Number" there).
  if (has(/^records-(lwc-)?highlights/)) {
    areas.add(hints.recordTitle ? 'recordTitle' : has(/^records-highlights-details-item$/) ? 'highlightsField' : 'highlights');
  }
  if (hints.helpIcon) areas.add('helpIcon');
  // The error popup of a failed save (targetCapture.js hints.errorPopover): its heading is Salesforce's.
  if (hints.errorPopover) areas.add(hints.errorPopover === 'header' ? 'errorPopoverHeader' : 'errorPopover');
  // Salesforce's own components on a record page (component ids seen live in an Account page DOM).
  const comps = [...(hints.componentIds || []), ...(hints.sfComponents || [])];
  const comp = (re) => comps.some((c) => re.test(c));
  if (comp(/^runtime_sales_activities/)) areas.add('activityTimeline');
  // Industries Timeline (issue #31, Health Cloud org): industries_common-timeline-header holds the setup's name in an
  // h2 and its picker (lightning-button-menu, its items lightning-menu-item); the line under it ("All Events • Most Recent
  // Event") is a div of Salesforce's.
  if (has(/^industries_common-timeline-header$/)) areas.add(has(/^(h2|lightning-menu-item|lightning-button-menu)$/) ? 'timelineName' : 'timelineHeader');
  // Identity verification (issue #26, Health Cloud org, a screen flow with industries_common:identityVerification):
  // a verify row's label is legend > span in industries_common-identity-verifier (the record's value under it is
  // legend > p); a search result's labels ("Date of Birth:") are spans in industries_common-identity-search.
  if (has(/^industries_common-identity-verifier$/)) areas.add(has(/^p$/) ? 'identityVerificationValue' : 'identityVerification');
  else if (has(/^industries_common-identity-search$/)) areas.add('identityVerification');
  if (comp(/^runtime_sales_merge/)) areas.add('duplicates');
  if (comp(/^forceChatter_/)) areas.add('feed');
  // A utility item's label (its button, or the open panel's title) sits inside the item's component
  // (div[flexipageComponent][tsn=flexipage_richText] in the dev org Sales app): that is no text of the component.
  const utilityLabel = aura.includes('oneUtilityBarItem') || (aura.includes('oneUtilityBarPanel') && tags.slice(0, 3).includes('h2'));
  if (comp(/^flexipage_reportChart/) && !utilityLabel) areas.add('reportChart');
  // Lightning App Builder Rich Text component (dev org, checked live: p < div.uiOutputRichText <
  // div[data-aura-class=flexipageRichText] < flexipage-aura-wrapper < flexipage-component2).
  if (!utilityLabel && (aura.includes('flexipageRichText') || has(/^flexipage-rich-?text/) || comp(/^flexipage_richText/))) areas.add('richText');
  // Path: the guidance is in Aura divs (no custom tag names), so read their data-aura-class too.
  // Verified live on an Opportunity (Nov 2026): runtime_sales_pathassistantPathAssistantInfo wraps "Guidance for Success".
  if (has(/(^lightning-path|pathassistant)/) || aura.some((a) => /pathassistant/i.test(a))) areas.add('path');
  if (aura.some((a) => /pathassistantPathAssistantInfo/i.test(a)) || has(/pathassistant-?info/i)) areas.add('pathGuidance');
  // Path parts by page marker, so they are found in every language (dev org, checked live Nov 2026):
  // - the step button (Mark Stage as Complete, Mark as Current Stage, Select Closed Stage):
  //   span < button.slds-path__mark-complete < div < div[data-aura-class=runtime_sales_pathassistantPathAssistantHeader];
  // - the generic last step: span < a < li[data-target-selection-name=closedPathTab] (targetCapture.js keeps it in componentIds);
  // - the headings "Key Fields" and "Guidance for Success": an h2 in …PathAssistantFields / …PathAssistantInfo,
  //   outside the guidance text (div.uiOutputRichText).
  // A path with no path assistant marker (lightning-path, an LWC) is 'pathNoMarker': English words only there.
  if (areas.has('path')) {
    if (!aura.some((a) => /^runtime_sales_pathassistant/.test(a))) areas.add('pathNoMarker');
    if (aura.includes('runtime_sales_pathassistantPathAssistantHeader')) areas.add('pathButton');
    if ((hints.componentIds || []).includes('closedPathTab')) areas.add('pathClosed');
    const inCoach = aura.some((a) => /^runtime_sales_pathassistantPathAssistant(Info|Fields)$/.test(a));
    if (inCoach && tags.slice(0, 5).includes('h2') && !aura.includes('uiOutputRichText')) areas.add('pathHeading');
  }
  // Calendar page (/lightning/o/Event/home, checked live): Salesforce's own Aura calendar. Header buttons
  // (button.new-event-button carries no action name: it is not the NewEvent global action), day headers
  // (forceCalendarDayHeader) and the sidebar (calendarListPanel > calendarListItem). Event boxes
  // (runtime_calendar-timed-event; all-day strip runtime_calendar-horizontal-layout-display) show record data.
  // Global header (checked live): header[data-aura-class=oneHeader] holds search, notifications and the
  // event reminder popup (div[data-aura-class=unsCardQueue]). The nav bar and app name are not part of it.
  if (!areas.has('navTab') && !areas.has('appName') && (aura.some((a) => /^(oneHeader|unsCardQueue|forceSearchDesktopHeader)$/.test(a)) || has(/^(one-header|search_dialog-)/))) {
    areas.add('globalHeader');
    if (aura.some((a) => /^(unsCardQueue|unsNotificationCardFrame)$/.test(a))) areas.add('headerNotification');
  }
  if (has(/^runtime_calendar-[\w-]*event$/)) areas.add('calendarEvent');
  if (aura.some((a) => /^(forceCalendar|calendarHome)/.test(a)) && !has(/^runtime_calendar-/)) {
    areas.add('calendar');
    if (aura.includes('calendarListItem')) areas.add('calendarList');
    // My Events is Salesforce's own calendar: its checkbox is input#calendarToggle-03A0000000000000001 in every
    // org and language (dev org, checked live). targetCapture.js sends that Id as hints.calendarId.
    if (areas.has('calendarList') && hints.calendarId === MY_EVENTS_CALENDAR_ID) areas.add('calendarOwn');
  }
  // Pipeline Inspection (/lightning/o/Opportunity/pipelineInspection, checked live Nov 2026): Salesforce's own
  // page in div[data-aura-class=runtime_pipeline_inspectorPipelineInspectorHome]. Metric tiles
  // (runtime_pipeline_inspector-kpi-panel), filters (runtime_pipeline_inspectorHighlightPanel), Metrics picker and
  // buttons (runtime_pipeline_inspectorActionsBar, ...RecordsView) are Salesforce text. The view name is a list view
  // (lst-list-view-picker), the h1 above it is the object name, and the list status line ("0 items • Filtered by
  // Close Date, Type") is force-list-view-manager-status-info. The list rows hold field labels and record values.
  if (aura.some((a) => /^runtime_pipeline_inspector/.test(a)) || has(/^runtime_pipeline_inspector-/)) {
    areas.add('pipelineInspection');
    if (has(/^lst-list-view-picker/)) areas.add('pipelineView');
    else if (has(/^force-list-view-manager-status-info$/)) areas.add('pipelineStatus');
    else if (has(/^(th|td|table|lightning-datatable)$/)) areas.add('pipelineGrid');
    else if (has(/^h1$/)) areas.add('pipelineObjectName');
    if (has(/^runtime_pipeline_inspector-kpi-panel$/)) areas.add('pipelineMetric');
  }
  // Forecasts page (/lightning/page/forecasting, scratch org checked live Dec 2026, issue #137): Salesforce's own
  // page (data-aura-class runtime_sales_forecasting…). A summary column header is a th in the table of
  // runtime_sales_forecastingForecastingTreeView: single category rollup columns show Forecast Category values,
  // cumulative ones (Commit Forecast…) are Salesforce text, custom columns are ForecastingColumnDefinition names.
  if (aura.some((a) => /^runtime_sales_forecasting/.test(a)) || has(/^runtime_sales_forecasting-/)) {
    areas.add('forecasts');
    // targetCapture.js keeps the first class of each data-aura-class: the grid is table[forceVirtualTreeGrid] inside
    // div[uiScroller runtime_sales_forecastingForecastingTreeView].
    if (has(/^th$/) && aura.some((a) => a === 'forceVirtualTreeGrid' || a === 'runtime_sales_forecastingForecastingTreeView')) areas.add('forecastColumn');
  }
  // Utility bar (checked live): span.itemTitle < button < div[oneUtilityBarItem] <
  // div[flexipageComponent][tsn=runtime_sales_todo_list_unifiedToDoListAuraWrapper] < ul.slds-utility-bar; an open
  // item's panel title is h2.panelTitle < div[oneUtilityBarPanel]. Item labels are set in App Manager → Utility Items.
  // Only the label: the item's button, or the open panel's own title (not the records listed in the panel).
  // The open panel is outside the item's component (dev org, checked live: h2.panelTitle < … < div[oneUtilityBarPanel]
  // < div[oneUtilityBarContainer]); targetCapture.js sends the component inside the panel as hints.utilityPanelComponent
  // (To Do List: div[data-aura-class=runtime_sales_todo_listUnifiedToDoListAuraWrapper]).
  if (utilityLabel) {
    areas.add('utilityBar');
    if (comp(/^runtime_sales_todo_list/) || /^runtime_sales_todo_list/.test(hints.utilityPanelComponent || '')) areas.add('utilityToDo');
  }
  // File upload area of the Files related list (checked live): "Upload Files" / "Or drop files" are a span <
  // label < lightning-primitive-file-droppable-zone < lightning-input < div[forceContentFileDroppableZone].
  if (aura.includes('forceContentFileDroppableZone') || has(/^lightning-primitive-file-droppable-zone$/)) areas.add('fileUpload');
  // In-App Guidance (dev org, Dec 2026, issue #139): targetCapture.js sends hints.prompt ('floating': a floating prompt or
  // walkthrough step, one-floating-panel-content > section.slds-popover_prompt; 'docked': a docked prompt,
  // force-declarative-docked-content in div.slds-docked-composer) and hints.promptPart (which text of it).
  if (hints.prompt === 'floating' || hints.prompt === 'docked') areas.add('inAppGuidance');
  // Chatbots and messaging (issue #140): targetCapture.js sends hints.chat ('bot': the Einstein Bot Builder;
  // 'messagingComponent': a messaging component's page; 'conversation': the agent's conversation panel).
  if (hints.chat === 'bot') areas.add('chatbot');
  if (hints.chat === 'messagingComponent') areas.add('messagingComponent');
  if (hints.chat === 'conversation') areas.add('conversation');
  const custom = tags.filter((t) => /^c-/.test(t));
  if (custom.length || (hints.auraCustom || []).length) areas.add('customComponent');
  return areas;
}

// ---------- language ----------

export function languageName(code) {
  if (!code) return null;
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'language' });
    return dn.of(code.replace('_', '-')) || code;
  } catch {
    return code;
  }
}

function languageStep(org) {
  const user = org.userLanguage;
  if (user && org.defaultLanguage && user !== org.defaultLanguage) {
    return `Language: ${languageName(user)} (the language you are viewing now)`;
  }
  return 'Language: the language you want to translate into';
}

function isDefaultLanguage(org) {
  return !org.userLanguage || !org.defaultLanguage || org.userLanguage === org.defaultLanguage;
}

// ---------- master labels (another language than the org default) ----------
// Describes hold the labels of the language you view; Translation Workbench and Object Manager list items by
// their master label (dev org, French: the row "Paint Color" holds "Couleur de peinture"). org.masterDescribes
// (background.js, sfApi.loadMasterDescribe) holds the master labels, by object API name.

const masterObject = (org, objectName) => (isDefaultLanguage(org) ? null : org.masterDescribes?.[objectName] || null);
const masterField = (org, objectName, fieldName) => masterObject(org, objectName)?.fields?.find((x) => x.name === fieldName) || null;

/** Master label of a field: its describe label in the default language, else from the master describe (or null). */
function masterFieldLabel(org, d, f) {
  return isDefaultLanguage(org) ? f.label : masterField(org, d.name, f.name)?.label || null;
}

/** "Label (API_Name)", or the API name alone when the label is not known. */
const labelAndApi = (label, api) => (label && label !== api ? `${label} (${api})` : api);

/**
 * Where the master label is edited, for every language. Default language: the labels you see. Another
 * language: master labels with API names, since the page shows translations.
 * `d` is the object describe, `f` the field (or null), `tail` the last steps, e.g. 'Values → Edit'.
 */
function objectManagerNote(org, prefix, d, f, tail) {
  const own = f ? ownerField(org, d, f) : { d, f };
  if (isDefaultLanguage(org)) return `${prefix}: Object Manager → ${own.d.label}${f ? ` → Fields → ${f.label}` : ''} → ${tail}.`;
  const obj = labelAndApi(masterObject(org, own.d.name)?.label, own.d.name);
  const field = f ? ` → Fields → ${labelAndApi(masterField(org, d.name, f.name)?.label, own.f.name)}` : '';
  return `${prefix.replace(/ \(default language\)$/, '')} (${languageName(org.defaultLanguage)}): Object Manager → ${obj}${field} → ${tail}.`;
}

/** Workbench row of a field: its label in the default language; else its master label and API name. */
function fieldRow(org, d, f) {
  if (isDefaultLanguage(org)) return { row: f.label };
  const master = masterFieldLabel(org, d, f);
  const api = ownerField(org, d, f).f.name;
  return { row: labelAndApi(master || f.label, api), rows: [master, api, f.label] };
}

/**
 * A custom Contact field as a person account shows it: "Account.Color__pc" → "Color__c", else null (#136).
 * Salesforce adds every custom Contact field to Account with the ending __pc; it has no translation of its own.
 */
export function personContactField(objectName, fieldName) {
  return objectName === 'Account' && /__pc$/.test(fieldName || '') ? `${fieldName.slice(0, -2)}c` : null;
}

/**
 * The object and field whose translation a field shows: the field itself, or for a person account's Contact
 * field (Account.Color__pc) the Contact field Color__c. Translation Workbench lists it under Contact only.
 */
function ownerField(org, d, f) {
  const name = personContactField(d.name, f.name);
  if (!name) return { d, f, person: false };
  const c = (org.objects || []).find((o) => o.name === 'Contact');
  return { d: { name: 'Contact', label: c?.label || 'Contact', labelPlural: c?.labelPlural || 'Contacts', custom: false }, f: { ...f, name }, person: true };
}

/** The note on a person account's Contact field card: where its translation is. */
const personNote = (own) => `Person accounts show this Contact field. It is translated on Contact (${own.f.name}), and that translation shows on Contacts and on person accounts.`;

// ---------- result builders ----------

// Translate page dropdown values, read from the live page (Setup Component and Aspect <select>s).
export const WB_COMPONENT = {
  'Custom Field': 'CustomFieldDefinition',
  'Standard Field Help': 'FieldAttributes',
  'Picklist Value': 'PicklistMaster',
  'Global Value Set': 'SharedPicklistDefinition',
  'Record Type': 'RecordType',
  Action: 'QuickActionDefinition',
  'Validation Error Message': 'ValidationFormula',
  // Lookup filter messages (issue #17, dev org): Object lists the objects with a filter; Aspect picks the message.
  'Lookup Filter': 'NamedFilter',
  App: 'TabSet',
  'Web Tab': 'CustomTabDefinition',
  'Button and Link Label': 'WebLink',
  'Layout Section': 'LayoutSection',
  Flow: 'FlowDefinition',
  'Custom Label': 'ExternalString',
  'Address Country': 'AddressCountry',
  'Address State': 'AddressState',
  'Path Step Rich Text': 'PathAssistantStepInfo',
  'Pipeline Inspection Metric Configuration': 'PipelineInspMetricConfig',
  'Forecasting Column Definition': 'ForecastingColumnDefinition',
  'Timeline Object Definition': 'TimelineObjectDefinition',
  'Product Specification Type': 'ProductSpecificationType',
  // Decision Explainer message templates (issue #25): one row per template, the row text is the message.
  'Explainability Message Template': 'ExplainabilityMsgTemplate',
  'Identity Verification Process Custom Field Label': 'IdentityVerificationProcFld',
  // Record alert categories and templates (issue #28, Health Cloud org): Aspect picks the text (a template's subject
  // is "Body").
  'Record Alert Category': 'RecordAlertCategory',
  // Data Cloud data connectors (issue #24, dev org): an attribute's and an error's Object list is the connector, an
  // option's is the attribute (values are 15-character Ids).
  'Data Connector': 'DataConnector',
  'Data Connector Attribute': 'DataConnectorAttribute',
  'Data Connector Attribute Option': 'DataConnectorAttributeOpt',
  'Data Connector Error': 'DataConnectorError',
  'Record Alert Template': 'RecordAlertTemplate',
  // Reports and dashboards (#138, dev org).
  Report: 'Report',
  'Report Bucket Field': 'ReportBucketField',
  'Report Custom Summary Formula': 'ReportAggregate',
  'Report Row-Level Formula': 'ReportCustomDetailField',
  'Report Chart': 'ReportChart',
  Dashboard: 'Dashboard',
  'Dashboard Component': 'DashboardComponent',
  'Custom Report Type': 'CustomReportType',
  'Prompt Version': 'PromptVersion',
  'Messaging Component': 'ConversationMessageDefinition',
  // Field set labels (issue #18, dev org): Object lists the objects with a field set; no Aspect; the row is the label.
  'Field Set': 'FieldSet',
  // Apex sharing reasons (issue #19, dev org): Object lists custom objects with a reason, by label (values are key
  // prefixes); no Aspect; the row is the master label.
  'Apex Sharing Reason': 'CustomShareRowCause',
  // Workflow task subjects (issue #20, dev org): Object lists the objects with a workflow task (values are API
  // names); Aspect Subject (or Comment); the row is the master subject.
  'Workflow Task': 'ActionTask',
};
// Prompt Version aspects (dev org, Dec 2026, issue #139): with one chosen, each row shows that text of a version.
const WB_ASPECT = {
  'Field Label': 'master', 'Help Text': 'help', 'Related List Label': 'relationshiplabel', Description: 'description', 'Name Field Label': 'namefieldlabel',
  'Error Message': 'errormessage', 'Informational Message': 'infomessage', 'Input Label': 'inputlabel',
  Subject: 'master', Title: 'title', Body: 'body', 'Action Button Label': 'actionbuttonlabel', 'Dismiss Button Label': 'dismissbuttonlabel', Header: 'header',
};

// Setup Components offered on Translation Workbench → Override (read from the live page).
// Picklist Value, Layout Section and App are NOT overridable, so they stay on Translate.
const OVERRIDE_COMPONENTS = new Set(['Action', 'Button and Link Label', 'Custom Field', 'Custom Label', 'Flow', 'Record Type', 'Validation Error Message', 'Web Tab']);

/** WebLink.PageOrSobjectType of a Classic home page custom link: Translate's Object list names it "Home" (issue #23). */
export const HOME_PAGE_OBJECT = 'CustomPageItem';

/** Translate page steps, or Override steps when the item comes from a package (`pkg`; the org's own namespace is none, #116). */
export function workbench(org, { component, object, objectLabel, aspect, row, rows, pkg: prefix, parent, rowId }) {
  const pkg = prefix && prefix !== org.namespace ? prefix : null;
  const override = pkg && OVERRIDE_COMPONENTS.has(component);
  const steps = override
    ? ['Setup → Translation Workbench → Override', `Package: the one with namespace "${pkg}"`, languageStep(org), `Setup Component: ${component}`]
    : ['Setup → Translation Workbench → Translate', languageStep(org), `Setup Component: ${component}`];
  if (objectLabel) steps.push(`Object: ${objectLabel}`);
  if (aspect) steps.push(`Aspect: ${aspect}`);
  if (row) steps.push(`Find the row: ${row}`);
  const goto = {
    page: override ? 'override' : 'workbench',
    package: override ? pkg : null,
    component: WB_COMPONENT[component],
    componentLabel: component,
    object: object || null,
    objectLabel: objectLabel || null,
    aspect: WB_ASPECT[aspect] || null,
    rows: [...new Set((rows || [row]).filter(Boolean))],
    // Picklist Value is a tree on the Translate page: values sit under their field's node.
    parent: parent || null,
    // The item's Salesforce Id: a report's row is found by it, since many reports can share one name (#138).
    ...(rowId ? { rowId } : {}),
    // buildGotoUrl looks for own names without this prefix too.
    ...(org.namespace ? { ownNamespace: org.namespace } : {}),
  };
  const out = { source: override ? SOURCE.OVERRIDE : SOURCE.WORKBENCH, steps, url: override ? SETUP.override : SETUP.workbench, goto };
  if (override) out.packageNote = `Comes from the "${pkg}" package. Package items are translated on the Override page, not Translate.`;
  else if (pkg) out.packageNote = `Comes from the "${pkg}" package. Override does not support ${component}, so use Translate. Translate does not let you edit a row that the package locks.`;
  return out;
}

const RENAME_EDIT = (objectName, lang) =>
  `/lightning/setup/RenameTab/page?address=${encodeURIComponent(
    `/_ui/common/i18n/RenameTabStageManager?id=${objectName}&l=${lang}&setupid=RenameTab`
  )}`;
export const DEEP = {
  renameEdit: RENAME_EDIT,
  labelNewTranslation: (labelId) => `/lightning/setup/ExternalStrings/page?address=${encodeURIComponent(`/01j/e?Parent=${labelId}`)}`,
  labelEditTranslation: (locId) => `/lightning/setup/ExternalStrings/page?address=${encodeURIComponent(`/${locId}/e`)}`,
};

function customLabelResult(org, label, confidence, translations, matchedLanguage) {
  const existing = (translations || []).map((t) => t.Language);
  const ns = label.NamespacePrefix ? `${label.NamespacePrefix}__` : '';
  const userLang = org.userLanguage;
  const hasUserLang = userLang && existing.includes(userLang);
  // Not every translation was read (sfApi.js loadLabelTranslations, issue #138): none seen is not "none".
  const unread = !!org.labelsRead && !org.labelsRead.has(label.Id);
  const notes = [];
  if (matchedLanguage) notes.push(`Matched the ${languageName(matchedLanguage)} translation, not the master value.`);
  notes.push(`Master value (${languageName(label.Language)}): "${truncate(label.Value, 120)}"`);
  const into = existing.length ? `Translated into: ${existing.map(languageName).join(', ')}` : '';
  if (unread) notes.push(into ? `${into}. Not all of its translations were read.` : 'Its translations were not read.');
  else notes.push(into || 'No translations yet.');
  if (label.NamespacePrefix) notes.push(`Managed package label (${label.NamespacePrefix}). Your entry is an override.`);
  if (isDefaultLanguage(org)) notes.push('To change the master text itself, click Edit on the label.');
  return {
    key: `label:${label.Id}`,
    source: SOURCE.CUSTOM_LABEL,
    confidence,
    pkg: label.NamespacePrefix || null,
    title: `Custom label ${ns}${label.Name}`,
    subtitle: label.MasterLabel && label.MasterLabel !== label.Name ? label.MasterLabel : '',
    steps: [
      'Setup → Custom Labels',
      `Open ${ns}${label.Name}`,
      'Related list: Local Translations / Overrides',
      hasUserLang ? `Edit the ${languageName(userLang)} row` : unread ? "Edit your language's row, or click New if it has none" : 'Click New and pick the language',
    ],
    url: SETUP.customLabel(label.Id),
    // existing: language → translation record Id, so the button can open Edit instead of New
    goto: {
      page: 'label',
      labelId: label.Id,
      masterLanguage: label.Language,
      existing: Object.fromEntries((translations || []).filter((t) => t.Id).map((t) => [t.Language, t.Id])),
      namespace: label.NamespacePrefix || null,
      ...(unread ? { unread: true } : {}),
    },
    copy: `$Label.${label.NamespacePrefix || 'c'}.${label.Name}`,
    notes,
  };
}

function renameSteps(org, { custom, tabLabel }) {
  return [
    'Setup → Rename Tabs and Labels',
    `Select Language: ${languageStep(org).replace(/^Language: /, '')}`,
    `In the ${custom ? 'Custom Tabs' : 'Standard Tabs'} list, find the "${tabLabel}" row and click Edit`,
  ];
}

function objectResult(org, obj, confidence, plural, tab) {
  const notes = [];
  if (obj.custom) notes.push(objectManagerNote(org, 'Master label (default language)', obj, null, 'Edit'));
  return {
    key: `object:${obj.name}`,
    source: SOURCE.RENAME_TABS,
    confidence,
    title: `${obj.custom ? 'Custom' : 'Standard'} object name: ${obj.label}`,
    subtitle: `API name ${obj.name}`,
    steps: [
      ...renameSteps(org, { custom: obj.custom, tabLabel: tab?.Label || obj.labelPlural }),
      `${obj.custom ? 'On that page' : 'Step 1 page'}: change the ${plural ? 'Plural' : 'Singular'} name, then Save`,
    ],
    url: SETUP.renameTabs,
    goto: { page: 'rename', object: obj.name, custom: obj.custom, tabLabel: tab?.Label || obj.labelPlural, plural: !!plural },
    copy: obj.name,
    notes,
  };
}

// Labels Lightning shows for standard fields whose describe label differs (checked live, Nov 2026:
// OwnerId "Owner ID" shows "Account Owner", Opportunity.AccountId "Account ID" shows "Account Name").
const STD_DISPLAY = {
  OwnerId: (d) => [`${d.label} Owner`, 'Owner'],
  AccountId: () => ['Account Name'],
  ContactId: () => ['Contact Name'],
  RecordTypeId: (d) => [`${d.label} Record Type`, 'Record Type'],
  Name: (d) => [`${d.label} Name`],
  Site: (d) => [`${d.label} Site`], // not "Site", unlike "Phone" (dev org, Dec 2026)
};
// Labels that another object's Step 2 row holds, by field API name (issue #122). Each was proven in the dev org (Dec
// 2026): the row was renamed and the label changed on the objects in `on`. Those objects have no row for it, and a
// row such as "Contact Account" changes nothing there.
const BORROWED_LABELS = {
  AccountId: { object: 'Account', label: 'Account Name', on: ['Contact', 'Opportunity', 'Case', 'Contract', 'Order'] },
  ContactId: { object: 'Contact', label: 'Contact Name', on: ['Case'] },
  ContactPhone: { object: 'Contact', label: 'Contact Phone', on: ['Case'] },
  ContactEmail: { object: 'Contact', label: 'Contact Email', on: ['Case'] },
  ContactMobile: { object: 'Contact', label: 'Contact Mobile', on: ['Case'] },
  LeadSource: { object: 'Lead', label: 'Lead Source', on: ['Contact', 'Opportunity'] },
  ContractId: { object: 'Contract', label: 'Contract Number', on: ['Order'] },
};
// Labels that are another object's own name, by field API name (issue #2): no Step 2 row holds them, they change
// with the object's Singular name on Step 1. Proven in the dev org (Dec 2026): Account's French name set to "Client
// SFTL" made Asset.AccountId "Client SFTL" in the describe; Asset's "Asset Account" row did not change it.
const OBJECT_NAME_LABELS = {
  AccountId: { object: 'Account', on: ['Asset'] },
};
// Audit fields: Salesforce names them, and Rename Tabs and Labels does not list them.
const SYSTEM_FIELDS = new Set(['CreatedById', 'LastModifiedById', 'CreatedDate', 'LastModifiedDate', 'SystemModstamp']);

/**
 * The describe with each field's highlights panel labels added (f.layoutLabels, from
 * sfApi.compactLayoutLabels). A copy: cached describes are not changed.
 */
export function withLayoutLabels(d, labels) {
  if (!d || !labels) return d;
  return { ...d, fields: (d.fields || []).map((f) => (labels[f.name]?.length ? { ...f, layoutLabels: labels[f.name] } : f)) };
}

/**
 * The relationship name of the related list a row text is in: from the page metadata (a Dynamic Related List
 * or a related list component), else from the list's title link (hints.relatedListApi, #98).
 */
export function rowListName(pc, hints) {
  const name = pc?.props?.relatedListApiName || hints?.relatedListApi || '';
  return /^[A-Za-z0-9_]+$/.test(name) ? name : null;
}

/**
 * Every label a field can show on a Lightning page: the describe label first. The highlights panel labels
 * (layoutLabels) come from Salesforce in the user's language; the English rules below cover the rest.
 */
export function displayLabels(d, f) {
  const out = [f.label, ...(f.layoutLabels || [])];
  if (!f.custom && f.label) {
    const prefix = `${d.label} `;
    // "Account Phone" shows as "Phone", "Account Description" as "Description".
    if (f.label.startsWith(prefix) && f.label.length > prefix.length) out.push(f.label.slice(prefix.length));
    // Lookups: "Created By ID" shows as "Created By", "Parent Account ID" as "Parent Account".
    if (f.type === 'reference' && / ID$/.test(f.label)) out.push(f.label.slice(0, -3));
    out.push(...(STD_DISPLAY[f.name]?.(d) || []));
  }
  return [...new Set(out.filter(Boolean))];
}

function fieldLabelMatch(needle, d, f) {
  let out = null;
  for (const l of displayLabels(d, f)) out = best(out, matchType(needle, l));
  return out;
}

/**
 * One card for every text Salesforce writes and translates itself. Same title and first step everywhere;
 * `subtitle` says what was found, `steps` adds an optional "to show different text" fix.
 */
export const SALESFORCE_TEXT = {
  title: 'Salesforce text',
  step: 'Salesforce writes and translates this text. Admins cannot change or translate it.',
};

function salesforceTextResult(key, confidence, extra = {}) {
  return {
    key,
    source: SOURCE.SALESFORCE,
    confidence,
    url: null,
    notes: [],
    ...extra,
    title: SALESFORCE_TEXT.title,
    steps: [SALESFORCE_TEXT.step, ...(extra.steps || [])],
  };
}

function systemFieldResult(d, f, confidence, what = 'System field') {
  return {
    ...salesforceTextResult(`field:${d.name}.${f.name}`, confidence, { subtitle: `${what} ${d.name}.${f.name}` }),
    url: SETUP.objectFields(d.name),
    copy: `${d.name}.${f.name}`,
  };
}

/**
 * The Step 2 (master) label of a renamed standard field, when the label proves it: one "/" part equals the
 * API name as words (R-01: BillingAddress "Billing Address/Main Address" is "Billing Address" on Step 2).
 */
function renamedMasterLabel(f) {
  const parts = String(f.label || '').split('/').map((s) => s.trim());
  if (parts.length < 2) return null;
  const words = normalize(String(f.name || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2'));
  return parts.find((p) => normalize(p) === words) || null;
}

/**
 * The labels a page shows for a standard field, best first (issue #109). Step 2 names its rows by them, not by the
 * API label: "Account Record Type", not "Record Type ID" (dev org, 12 standard objects, Dec 2026). The object is
 * named by its API name too, since Step 2 keeps Salesforce's own name for a renamed object.
 */
function stepTwoLabels(org, d, f) {
  const label = masterFieldLabel(org, d, f) || f.label;
  const objects = [String(d.name).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\d+$/, ''), masterObject(org, d.name)?.label || d.label];
  const std = objects.flatMap((o) => STD_DISPLAY[f.name]?.({ label: o }) || []);
  // Contact and Lead show "Name", the others "Opportunity Name"; only one of the two is on Step 2.
  if (f.name === 'Name') return [...new Set(['Name', ...std])];
  const rules = objects.flatMap((o) => displayLabels({ label: o }, { ...f, label, layoutLabels: null }));
  return [...new Set([...std, ...(f.layoutLabels || []), ...rules.filter((l) => l !== label)])];
}

/** "Its label in Salesforce is …", or the label the page shows when it differs (R-05: "Account Record Type"). */
function fieldLabelNote(prefix, d, f, hints = {}) {
  const hl = hints.highlightsLabel;
  const shown = hl && displayLabels(d, f).some((l) => normalize(l) === normalize(hl)) ? hl : f.name === 'RecordTypeId' ? `${d.label} Record Type` : null;
  if (shown && normalize(shown) !== normalize(f.label)) return `${prefix} The page shows it as "${shown}"; its API label is "${f.label}".`;
  return `${prefix} Its label in Salesforce is "${f.label}".`;
}

function fieldLabelResult(org, d, f, confidence) {
  if (SYSTEM_FIELDS.has(f.name)) return systemFieldResult(d, f, confidence);
  // A custom object's standard fields (Owner ID, Record Type ID, Deleted) are Salesforce's own; Rename Tabs
  // and Labels was the wrong place for them (dev org A-10, A-13). Its Name field keeps the Rename Tabs card.
  if (!f.custom && d.custom && f.name !== 'Name') return systemFieldResult(d, f, confidence, 'Standard field');
  // A custom object's Name field: Rename Tabs and Labels → Custom Tabs → Edit shows it as "Record Name" on
  // the object's own page, next to the object names; there is no Step 2 (seen in an org, Polish, Nov 2026).
  if (!f.custom && d.custom) {
    const tabLabel = d.labelPlural || d.label;
    return {
      key: `field:${d.name}.${f.name}`,
      source: SOURCE.RENAME_TABS,
      confidence,
      title: `Record name label: ${d.label} → ${f.label}`,
      subtitle: `API name ${d.name}.${f.name}`,
      steps: [
        ...renameSteps(org, { custom: true, tabLabel }),
        `On that page: change "Record Name" (now "${masterFieldLabel(org, d, f) || f.label}"), then Save`,
      ],
      url: SETUP.renameTabs,
      goto: { page: 'rename', object: d.name, custom: true, tabLabel, recordName: true, recordNameLabel: masterFieldLabel(org, d, f) || f.label },
      copy: `${d.name}.${f.name}`,
      notes: [],
    };
  }
  const nameOf = f.custom ? null : OBJECT_NAME_LABELS[f.name];
  if (nameOf?.on.includes(d.name)) {
    const owner = (org.objects || []).find((o) => o.name === nameOf.object) || { name: nameOf.object, label: nameOf.object, labelPlural: `${nameOf.object}s`, custom: false };
    return {
      ...objectResult(org, owner, confidence, false, null),
      key: `field:${d.name}.${f.name}`,
      title: `Standard field label: ${d.label} → ${f.label}`,
      subtitle: `API name ${d.name}.${f.name}`,
      copy: `${d.name}.${f.name}`,
      notes: [`This label is the ${owner.label} object's own name (its Singular name). A change there shows everywhere that name is used.`],
    };
  }
  const borrowed = f.custom ? null : BORROWED_LABELS[f.name];
  if (borrowed?.on.includes(d.name)) {
    const owner = (org.objects || []).find((o) => o.name === borrowed.object);
    const tabLabel = owner?.labelPlural || `${borrowed.object}s`;
    return {
      key: `field:${d.name}.${f.name}`,
      source: SOURCE.RENAME_TABS,
      confidence,
      title: `Standard field label: ${d.label} → ${f.label}`,
      subtitle: `API name ${d.name}.${f.name}`,
      steps: [
        ...renameSteps(org, { custom: false, tabLabel }),
        'On the Step 1 page, click Next (do not change anything)',
        `Step 2 page: find "${borrowed.label}", change it, then Save`,
      ],
      url: SETUP.renameTabs,
      goto: { page: 'rename', object: borrowed.object, custom: false, tabLabel, fieldLabel: borrowed.label, fieldName: null },
      copy: `${d.name}.${f.name}`,
      notes: [`This label belongs to the ${owner?.label || borrowed.object} object. A change there shows on every object that uses it.`],
    };
  }
  if (!f.custom) {
    // Step 2 lists fields by their master label: in another language, the master describe's label.
    const shownLabel = f.label;
    const shownLabels = stepTwoLabels(org, d, f);
    f = { ...f, label: masterFieldLabel(org, d, f) || f.label };
    // Owner and Record Type: a row named with the object ("Account Owner"). Task and Event have no owner row.
    const named = f.name === 'RecordTypeId' || (f.name === 'OwnerId' && !['Task', 'Event'].includes(d.name));
    const rowName = named ? shownLabels[0] : f.label;
    return {
      key: `field:${d.name}.${f.name}`,
      source: SOURCE.RENAME_TABS,
      confidence,
      title: `Standard field label: ${d.label} → ${shownLabel}`,
      subtitle: `API name ${d.name}.${f.name}`,
      steps: [
        ...renameSteps(org, { custom: false, tabLabel: d.labelPlural || d.label }),
        'On the Step 1 page, click Next (do not change anything)',
        renamedMasterLabel(f)
          ? `Step 2 page: find "${renamedMasterLabel(f)}" (shown on the page as "${f.label}"), change it, then Save`
          : `Step 2 page: find "${rowName}", change it, then Save`,
      ],
      url: SETUP.renameTabs,
      goto: { page: 'rename', object: d.name, custom: d.custom, tabLabel: d.labelPlural || d.label, fieldLabel: f.label, fieldName: f.name, shownLabels },
      copy: `${d.name}.${f.name}`,
      notes: [],
    };
  }
  const own = ownerField(org, d, f);
  const notes = [objectManagerNote(org, 'Master label (default language)', d, f, 'Edit')];
  if (own.person) notes.unshift(personNote(own));
  if (f.type === 'reference') notes.push('Related list title for this lookup: same screen, Aspect "Related List Label".');
  return {
    key: `field:${d.name}.${f.name}`,
    source: SOURCE.WORKBENCH,
    confidence,
    title: `Custom field label: ${d.name}.${f.name}`,
    subtitle: `"${f.label}"`,
    ...workbench(org, { component: 'Custom Field', object: own.d.name, objectLabel: own.d.label, aspect: 'Field Label', ...fieldRow(org, d, f), pkg: namespaceOf(f.name) }),
    copy: `${d.name}.${f.name}`,
    notes,
  };
}

function helpTextResult(org, d, f, confidence) {
  const own = ownerField(org, d, f);
  const base = f.custom
    ? workbench(org, { component: 'Custom Field', object: own.d.name, objectLabel: own.d.label, aspect: 'Help Text', ...fieldRow(org, d, f), pkg: namespaceOf(f.name) })
    : workbench(org, { component: 'Standard Field Help', object: d.name, objectLabel: d.label, ...fieldRow(org, d, f) });
  return {
    key: `help:${d.name}.${f.name}`,
    confidence,
    title: `Help text for ${d.name}.${f.name}`,
    subtitle: `"${truncate(f.inlineHelpText, 80)}"`,
    ...base,
    copy: `${d.name}.${f.name}`,
    notes: [...(own.person ? [personNote(own)] : []), objectManagerNote(org, 'Master text', d, f, 'Edit')],
  };
}

function picklistResult(org, d, f, pv, confidence) {
  // State and Country/Territory picklists (BillingCountryCode, MailingStateCode...) have their own components.
  const address = /CountryCode$/.test(f.name) ? 'Address Country' : /StateCode$/.test(f.name) ? 'Address State' : null;
  if (address) {
    return {
      key: `address:${address}.${pv.value}`,
      confidence,
      title: `${address === 'Address Country' ? 'Country/territory' : 'State/province'} name`,
      subtitle: `"${pv.label}" (code: ${pv.value})`,
      ...workbench(org, { component: address, row: pv.label, rows: [pv.label, pv.value] }),
      copy: pv.value,
      notes: ['One translation for the whole org: it applies to every address field.', 'Master name: Setup → State and Country/Territory Picklists.'],
    };
  }
  // Field uses a Global Value Set (sfApi.loadValueSet; e.g. Demo_Language__c → "Demo Languages").
  // TW → Global Value Set is a tree of value set labels with their values under them (checked live).
  const vs = org.valueSets?.[`${d.name}.${f.name}`];
  // The Workbench tree lists values (and their fields) by master label: in another language, read from the
  // master describe or the field's metadata (both master), else the API value, which is often the same.
  const other = !isDefaultLanguage(org);
  const pvKnown = other
    ? masterField(org, d.name, f.name)?.picklistValues?.find((v) => v.value === pv.value)?.label || (vs?.values || []).find((v) => v.value === pv.value)?.label || null
    : pv.label;
  const pvMaster = pvKnown || pv.value;
  const fieldMaster = other ? masterFieldLabel(org, d, f) || f.label : f.label;
  const valueRows = [...new Set([pvMaster, pv.value, pv.label])];
  if (vs?.name) {
    const vsLabel = vs.label || vs.name;
    return {
      key: `picklist:${d.name}.${f.name}.${pv.value}`,
      confidence,
      title: `Global value set ${vsLabel}: picklist value`,
      subtitle: `"${pv.label}" (API value: ${pv.value}), used by ${d.name}.${f.name}`,
      ...workbench(org, { component: 'Global Value Set', row: `${pvMaster} (value set: ${vsLabel})`, rows: valueRows, pkg: vs.namespace || null, parent: vsLabel }),
      copy: pv.value,
      valueSet: vs.name, // the panel saves through GlobalValueSetTranslation (workbenchEdit.js workbenchTarget)
      notes: [
        'One translation for every field that uses this value set.',
        'Setup Component "Picklist Value" does not list values of a global value set.',
        `Master label${other ? ` (${languageName(org.defaultLanguage)})` : ''}: Setup → Picklist Value Sets → ${vsLabel} → Values → Edit.`,
      ],
    };
  }
  // The note only when the value set was not read: a standard picklist never uses a Global Value Set, and
  // a read value set without a name is the field's own (A-03, A-24).
  const own = ownerField(org, d, f);
  const notes = f.custom && !vs ? ['If the field uses a Global Value Set, pick Setup Component "Global Value Set" instead.'] : [];
  if (own.person) notes.unshift(personNote(own));
  if (!pv.active) notes.push('This value is inactive.');
  if (other && pvKnown) notes.push(`Master label of this value: "${pvKnown}".`);
  notes.push(objectManagerNote(org, 'Master label', d, f, 'Values → Edit'));
  const wb = workbench(org, { component: 'Picklist Value', object: own.d.name, objectLabel: own.d.label, row: `${pvMaster} (field: ${fieldMaster})`, rows: valueRows, pkg: namespaceOf(f.name), parent: fieldMaster });
  // The tree names a standard field in the language Setup is shown in (French: "Catégorie de prévision" for
  // Forecast Category, scratch org Dec 2026, issue #137), its values by master label: both field labels are tried.
  if (wb.goto) wb.goto.parents = [...new Set([fieldMaster, f.label].filter(Boolean))];
  return {
    key: `picklist:${d.name}.${f.name}.${pv.value}`,
    confidence,
    title: `Picklist value on ${d.name}.${f.name}`,
    subtitle: `"${pv.label}" (API value: ${pv.value})`,
    ...wb,
    copy: pv.value,
    notes,
  };
}

// Standard fields Data Translation supports out of the box (Salesforce Help: "Enable Data Translation").
const DATA_TRANSLATION_FIELDS = { Product2: ['Name', 'Description'], ProductCategory: ['Name', 'Description'] };

function dataResult(org, dt, f, confidence, row) {
  const notes = [];
  if (row?.Language) notes.push(`Matched the existing ${languageName(row.Language)} translation.`);
  if (dt.rowsUnread) notes.push('The translations of this record were not read.');
  else if (dt.recordId) {
    const langs = [...new Set(dt.rows.map((r) => r.Language).filter(Boolean))];
    notes.push(langs.length ? `This record is translated into: ${langs.map(languageName).join(', ')}.` : 'This record has no translations yet.');
  }
  notes.push('No Translations tab on the record? An admin adds it to the record page in Lightning App Builder.');
  if (f.name !== 'Name') notes.push('Translate Name first. Other fields need a Name translation for that language.');
  notes.push('Bulk option: Translation Workbench → Export / Import with Translation Type "Data". Uses data storage.');
  return {
    key: `data:${dt.object}.${f.name}`,
    source: SOURCE.DATA,
    confidence,
    title: `Record data: ${dt.object} ${f.label}`,
    subtitle: 'This is a value on the record, not a label',
    steps: [
      dt.recordId ? 'Open this record' : `Open the ${dt.object} record`,
      'Click its Translations tab',
      `Add or edit the row for ${languageStep(org).replace(/^Language: /, '')}`,
      `Fill in ${f.label}, then Save`,
    ],
    url: dt.recordId ? SETUP.record(dt.object, dt.recordId) : null,
    goto: dt.recordId ? { page: 'dataTranslation', object: dt.object, recordId: dt.recordId } : undefined,
    copy: f.name,
    notes,
  };
}

/** A value shown in a record field (targetCapture.js hints.fieldPart === 'value') that is not a picklist value. */
function recordValueResult(d, f) {
  const base = { key: `value:${d.name}.${f.name}`, source: SOURCE.NOT_TRANSLATABLE, confidence: 'confirmed', url: SETUP.objectFields(d.name), copy: `${d.name}.${f.name}`, notes: [] };
  if (f.name === 'CurrencyIsoCode') {
    return { ...salesforceTextResult(base.key, 'confirmed', { subtitle: `Currency name in ${d.label} → ${f.label}` }), url: base.url, copy: base.copy };
  }
  if (f.autoNumber) {
    return {
      ...base,
      title: `Auto-number: generated by Salesforce (${d.label} → ${f.label})`,
      subtitle: `${d.name}.${f.name} is an auto-number field`,
      steps: [
        'Salesforce generates this value from the field\'s display format. It is not translated.',
        `To change its prefix or format: Object Manager → ${d.label} → Fields → ${f.label} → Edit → Display Format (new records only).`,
      ],
    };
  }
  if (f.calculated) {
    return {
      ...base,
      title: `Formula output: ${d.label} → ${f.label}`,
      subtitle: `${d.name}.${f.name} is a formula field`,
      steps: [
        'The formula calculates this text. Translation tools do not change it.',
        `To translate it: Object Manager → ${d.label} → Fields → ${f.label} → Edit the formula, and return text from custom labels ($Label.c.Your_Label) instead of typed text.`,
      ],
    };
  }
  return {
    ...base,
    title: `Record data: a value typed on the record (${d.label} → ${f.label})`,
    subtitle: 'This is data stored on the record, not a label',
    steps: [...RECORD_DATA_STEPS],
  };
}

const RECORD_DATA_STEPS = [
  'Translation tools do not change values that people type on records.',
  'If every user must see it in their language, use a picklist field instead, or Data Translation where the object supports it.',
];

/** An event box on the Calendar page shows the Event's Subject (a.subject-link in runtime_calendar-timed-event). */
function calendarEventResult() {
  return {
    key: 'value:Event.Subject',
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'confirmed',
    title: 'Record data: Event subject',
    subtitle: 'An event on the calendar shows its Subject, typed on the event',
    steps: [...RECORD_DATA_STEPS],
    url: SETUP.objectFields('Event'),
    copy: 'Event.Subject',
    notes: [],
  };
}

/**
 * A picklist field's value on the record that matched none of its values. `allKnown`: the full value
 * list, inactive values included, was read from the field metadata; otherwise only active values are known.
 */
function notInPicklistResult(d, f, allKnown) {
  return {
    key: `value:${d.name}.${f.name}`,
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: allKnown ? 'confirmed' : 'exact',
    title: `${allKnown ? 'Not a value' : 'Not an active value'} of the picklist ${d.label} → ${f.label}`,
    subtitle: 'This value is stored on the record',
    steps: allKnown
      ? [
          'This value is stored on the record but is not a value of this picklist (unrestricted picklist, or imported data).',
          'Add it as a picklist value or fix the data. Then translate it in Translation Workbench → Picklist Value.',
        ]
      : [
          'This value is stored on the record but is not an active value of this picklist.',
          'If it is an inactive value, translate it in Translation Workbench → Picklist Value (inactive values are listed there).',
          'Otherwise it was saved in an unrestricted picklist or imported: add it as a picklist value or fix the data, then translate it in Translation Workbench → Picklist Value.',
        ],
    url: SETUP.objectFields(d.name),
    copy: `${d.name}.${f.name}`,
    notes: [],
  };
}

function dataOffResult(object, fieldName) {
  return {
    key: `data:${object}.${fieldName}`,
    off: true,
    source: SOURCE.DATA,
    confidence: 'context',
    title: `Record data: ${object} ${fieldName}`,
    subtitle: 'Data Translation is turned off in this org',
    steps: [
      'This is a value on the record, not a label.',
      'Data Translation can translate it, but it is off.',
      'To turn it on: Setup → Company Information → Edit → Enable Data Translation → Save.',
      'Then use the Translations tab on the record.',
    ],
    url: SETUP.companyInfo,
    notes: ['Needs the Modify All Data permission. Translations count against data storage.'],
  };
}

/** An org-built translation object (e.g. Demo_Translations__c) linked to the record. */
function customTranslationResult(d, child, record) {
  const url = record?.id && record.object === d.name ? `/lightning/r/${d.name}/${record.id}/related/${child.relationship}/view` : null;
  return {
    key: `customtr:${d.name}.${child.object}`,
    source: SOURCE.CUSTOM_OBJECT,
    confidence: 'context',
    title: `Your org's own translation object: ${child.label || child.object}`,
    subtitle: `${child.object}, linked to ${d.label}`,
    steps: [
      url ? 'Open this record' : `Open the ${d.label} record`,
      `Find the "${child.label || child.object}" related list`,
      'Add or edit the row for your language',
    ],
    url,
    copy: child.object,
    notes: ['Built by your org or an app, not a Salesforce translation feature. Ask your admin which one your team uses.'],
  };
}

function recordTypeResult(org, d, rt, confidence) {
  // Another language: the Workbench row is the master name (master describe), with the API name.
  const master = isDefaultLanguage(org) ? null : masterObject(org, d.name)?.recordTypeInfos?.find((x) => x.developerName === rt.developerName)?.name || null;
  const row = isDefaultLanguage(org) ? { row: rt.name } : { row: labelAndApi(master || rt.name, rt.developerName), rows: [master, rt.developerName, rt.name] };
  // In an org with a namespace (issue #116) the name alone does not say whose it is: the org data lists the packages'.
  const packages = org.namespace && rt.recordTypeId ? org.packageRecordTypes : null;
  const pkg = packages?.find((x) => id15(x.Id) === id15(rt.recordTypeId))?.NamespacePrefix || null;
  return {
    ...(packages && !pkg ? { ownRecordType: true } : {}),
    key: `rt:${d.name}.${rt.developerName}`,
    confidence,
    title: `Record type ${d.name}.${rt.developerName}`,
    subtitle: `"${rt.name}"`,
    ...workbench(org, { component: 'Record Type', object: d.name, objectLabel: d.label, aspect: 'Field Label', ...row, ...(pkg ? { pkg } : {}) }),
    copy: rt.developerName,
    notes: [],
  };
}

function quickActionResult(org, object, objectLabel, qa, confidence) {
  return {
    // A global action is "Global.NewContact" in page metadata and "NewContact" in the describe: one key (SB-10).
    key: `qa:${String(qa.name || '').replace(/^Global\./, '')}`,
    confidence,
    title: `Quick action ${qa.name}`,
    subtitle: qa.label ? `"${qa.label}"` : '',
    ...workbench(org, { component: 'Action', object, objectLabel, aspect: 'Field Label', row: qa.label || qa.name, rows: [qa.label, qa.name.split('.').pop()], pkg: namespaceOf(qa.name) }),
    copy: qa.name,
    notes: [],
  };
}

// Global actions Salesforce creates with every org. Translation Workbench → Action does not list them
// (checked live, Object Global: every row is custom; none of these), and Salesforce translates their labels.
const STANDARD_GLOBAL_ACTIONS = new Set(['NewTask', 'NewContact', 'NewCase', 'NewEvent', 'NewAccount', 'NewLead', 'NewOpportunity', 'LogACall', 'NewNote', 'NewGroup', 'SendEmail']);

// In an org with a namespace of its own they carry it too (acme__LogACall, Dec 2026).
const globalActionName = (org, name) => plainName(String(name || '').replace(/^Global\./, ''), org.namespace);
const isStandardGlobalAction = (org, name) => STANDARD_GLOBAL_ACTIONS.has(globalActionName(org, name));

/** A Salesforce standard action (global or feed) that TW → Action does not list. */
function standardActionResult(object, name, confidence, label) {
  const feed = object === 'FeedItem';
  return salesforceTextResult(`stdaction:${object}.${name}`, confidence, {
    subtitle: `Standard ${feed ? 'feed' : 'global'} action ${object}.${name}`,
    steps: [feed ? 'To show different text, use a custom quick action instead, then translate that.' : 'To show different text, create a custom global action and translate that.'],
    copy: `${object}.${name}`,
  });
}

function validationResult(org, vr, confidence, objLabel) {
  const obj = vr.EntityDefinition?.QualifiedApiName || '';
  return {
    key: `vr:${vr.Id}`,
    confidence,
    title: `Validation rule ${obj ? obj + '.' : ''}${vr.ValidationName}`,
    subtitle: `"${truncate(vr.ErrorMessage, 100)}"`,
    ...workbench(org, { component: 'Validation Error Message', object: obj, objectLabel: objLabel || obj, row: vr.ValidationName, rows: [vr.ValidationName, vr.ErrorMessage], pkg: vr.NamespacePrefix || null }),
    copy: vr.ValidationName,
    notes: [],
  };
}

/**
 * A rule's message in the language you view (org.validationTranslations, from the object's CustomObjectTranslation),
 * or null. The file names a managed package's rule with its namespace (acme__Rule); the plain name is the fallback,
 * for an org with a namespace of its own.
 */
function validationTranslation(org, vr) {
  const onObject = (org.validationTranslations || []).filter((t) => t.object === vr.EntityDefinition?.QualifiedApiName);
  const named = (name) => onObject.find((t) => t.name === name)?.errorMessage;
  return (vr.NamespacePrefix && named(`${vr.NamespacePrefix}__${vr.ValidationName}`)) || named(vr.ValidationName) || named(plainName(vr.ValidationName, org.namespace)) || null;
}

/**
 * Translated validation messages in the error popup of a failed save (issue #83): a rule whose error location is
 * the top of the page shows its message there. Every active rule of the objects in play is compared (background.js
 * reads the translations of those objects only), and each rule with the text gets a card.
 */
function addTranslatedValidationResults(org, needle, results, add) {
  let found = false;
  for (const vr of org.validationRules || []) {
    const tr = validationTranslation(org, vr);
    const mt = tr && matchType(needle, tr);
    // Untranslated or same in both languages: the master text pass already has this rule.
    if (!mt || results.some((r) => r.key === `vr:${vr.Id}` && r.confidence !== 'partial')) continue;
    const at = results.findIndex((r) => r.key === `vr:${vr.Id}`);
    if (at >= 0) results.splice(at, 1);
    const objLabel = (org.objects || []).find((x) => x.name === vr.EntityDefinition.QualifiedApiName)?.label;
    const r = validationResult(org, vr, mt === 'exact' ? 'confirmed' : mt, objLabel);
    r.subtitle = `"${truncate(tr, 100)}"`;
    r.notes = [
      mt === 'exact'
        ? `You pointed at the error message shown at the top of the page: this rule's ${languageName(org.userLanguage)} translation.`
        : `Matched the ${languageName(org.userLanguage)} translation: "${truncate(tr, 120)}".`,
      `Its master text is "${truncate(vr.ErrorMessage, 120)}".`,
      ...r.notes,
    ];
    add(r);
    if (mt === 'exact') found = true;
  }
  if (found) demoteSameTextLabels(results, 'this is a validation rule message, not a custom label.');
}

// A lookup filter's two messages (issue #17): the key's last part, the Workbench aspect and what the card calls it.
const LOOKUP_FILTER_MESSAGES = [
  { part: 'error', prop: 'errorMessage', aspect: 'Error Message', what: 'error message' },
  { part: 'info', prop: 'infoMessage', aspect: 'Informational Message', what: 'informational message' },
];

/**
 * A lookup filter message card. `lf`: { object, field, errorMessage, infoMessage } (master texts, loadLookupFilters);
 * `m`: one of LOOKUP_FILTER_MESSAGES. The Translate page lists one row per filter: the master message and the
 * "Lookup Filter Name", the field's API name without __c (dev org: SFTL_Account).
 */
function lookupFilterResult(org, lf, m, confidence, objLabel, fieldLabel) {
  const master = lf[m.prop];
  return {
    key: `lf:${lf.object}.${lf.field}.${m.part}`,
    confidence,
    title: `Lookup filter ${m.what}: ${objLabel || lf.object}.${fieldLabel || lf.field}`,
    subtitle: `"${truncate(master, 100)}"`,
    ...workbench(org, { component: 'Lookup Filter', object: lf.object, objectLabel: objLabel || lf.object, aspect: m.aspect, row: master, rows: [master, lf.field.replace(/__c$/, '')], pkg: namespaceOf(lf.field) }),
    copy: `${lf.object}.${lf.field}`,
    notes: [
      m.part === 'error'
        ? `The message the field ${fieldLabel || lf.field} shows when a record does not match its lookup filter.`
        : `The message the lookup search of the field ${fieldLabel || lf.field} shows about its lookup filter.`,
      ...(lf.active === false ? ['This filter is not active, so its message does not show now.'] : []),
    ],
  };
}

/**
 * Lookup filter messages that match the text (issue #17): the master text (org.lookupFilters), or the translation
 * in the language you view (org.lookupFilterTranslations, from the object's CustomObjectTranslation).
 */
function addLookupFilterResults(org, needle, add) {
  const translated = new Map((org.lookupFilterTranslations || []).map((t) => [`${t.object}.${t.field}`, t]));
  for (const lf of org.lookupFilters || []) {
    const obj = (org.objects || []).find((x) => x.name === lf.object);
    const fieldLabel = lf.fieldLabel || null; // as the page shows it (background.js, from the describe)
    for (const m of LOOKUP_FILTER_MESSAGES) {
      if (!lf[m.prop]) continue;
      const tr = translated.get(`${lf.object}.${lf.field}`)?.[m.prop] || null;
      const mt = matchType(needle, lf[m.prop]);
      const tm = !mt && tr ? matchType(needle, tr) : null;
      if (!mt && !tm) continue;
      const r = lookupFilterResult(org, lf, m, mt || tm, obj?.label, fieldLabel);
      if (tm) r.notes = [`Matched the ${languageName(org.userLanguage)} translation: "${truncate(tr, 120)}".`, ...r.notes];
      add(r);
    }
  }
}

/**
 * Active validation rules of an object that show their message under this field (Tooling ValidationRule
 * ErrorDisplayField; metadata names it errorDisplayField, the field's API name). Compared without case,
 * with or without the object prefix.
 */
function errorRulesOfField(org, objectName, fieldName, labels = []) {
  const want = new Set([fieldName, ...labels].filter(Boolean).map((x) => String(x).toLowerCase()));
  return (org.validationRules || []).filter((vr) => {
    if (vr.EntityDefinition?.QualifiedApiName !== objectName) return false;
    const df = String(vr.ErrorDisplayField || '').toLowerCase();
    return !!df && (want.has(df) || want.has(df.split('.').pop()));
  });
}

// Salesforce's own field messages (English). Only a shortcut: no page marker tells them from a validation rule's
// message (both are div.slds-form-element__help). In another language the field's rules are listed as 'context'.
const SF_FIELD_ERRORS = ['complete this field.', 'complete this field', 'enter a valid value.', 'this field is required.'];

function tabResult(org, tab, confidence) {
  if (!tab.IsCustom) {
    return {
      key: `tab:${tab.Name}`,
      source: SOURCE.RENAME_TABS,
      confidence,
      title: `Standard tab ${tab.Name}`,
      subtitle: `"${tab.Label}"`,
      steps: [...renameSteps(org, { custom: false, tabLabel: tab.Label }), 'Change the name, then Save'],
      url: SETUP.renameTabs,
      goto: { page: 'rename', object: null, custom: false, tabLabel: tab.Label },
      copy: tab.Name,
      notes: [],
    };
  }
  return {
    key: `tab:${tab.Name}`,
    confidence,
    title: `Custom tab ${tab.Name}`,
    subtitle: `"${tab.Label}" (Web, Visualforce, or Lightning tab)`,
    ...workbench(org, { component: 'Web Tab', row: tab.Label, pkg: namespaceOf(tab.Name) }),
    copy: tab.Name,
    notes: ['If the tab is not listed under Web Tab, check Rename Tabs and Labels → Custom Tabs.'],
  };
}

function appResult(org, app, confidence) {
  if (app.NamespacePrefix === 'standard') {
    // Checked in an org 2026-12-25 (#122): Translation Workbench → App has no row for a standard app with its
    // original name (Salesforce translates it). A renamed Lightning one gets a row, and users of that language
    // see the translation. A Classic standard app's label cannot be changed. AppMenuItem does not tell the two apart.
    return {
      key: `app:${app.Name}`,
      confidence,
      title: `Salesforce standard app ${app.Name}`,
      subtitle: `"${app.Label}"`,
      ...workbench(org, { component: 'App', aspect: 'Field Label', row: app.Label }),
      copy: app.Name,
      notes: [
        'Standard app with its original name: Salesforce translates it, and Translation Workbench → App has no row for it.',
        'For your own words: rename a Lightning app (App Manager → Edit), then translate the new name here. A Classic standard app keeps its name, so create a custom app instead.',
      ],
    };
  }
  return {
    key: `app:${app.Name}`,
    confidence,
    title: `App ${app.NamespacePrefix ? app.NamespacePrefix + '__' : ''}${app.Name}`,
    subtitle: `"${app.Label}"`,
    ...workbench(org, { component: 'App', aspect: 'Field Label', row: app.Label }),
    copy: app.Name,
    notes: [],
  };
}

// ---------- Path guidance ("Guidance for Success", PathAssistantStepInfo.Info) ----------

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
}

/** Rich text HTML → its visible lines (one per paragraph / list item), entities decoded, spaces collapsed. */
export function htmlLines(html) {
  return decodeEntities(
    String(html ?? '')
      .replace(/<\/?(p|div|br|li|ol|ul|h[1-6]|tr|td|th|table|blockquote|pre|hr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/<[^>]*$/, '') // a cut-off tag at the end
  )
    .split('\n')
    .map((l) => l.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\s ]+/g, ' ').trim())
    .filter(Boolean);
}

export const htmlToText = (html) => htmlLines(html).join(' ');

// Contained matches need a real phrase: a single word like "Client" or "a" says nothing.
const MIN_PATH_NEEDLE = 12;

/**
 * 'exact' when the text is the whole guidance or one whole line of it (the element you point at is
 * usually one list item), 'partial' when a phrase of it, or the guidance plus more, else null.
 */
// The heading above the guidance (Salesforce text). Highlights often start with it. English only: a highlight
// has no page marker for the part of it that is the heading (pointing at the heading itself is found by its
// marker in detectAreas, in any language). In another language a highlight with the heading still matches
// the step as 'partial' (the selection runs past the guidance).
const GUIDANCE_HEADINGS = ['guidance for success'];
function stripGuidanceHeading(n) {
  for (const h of GUIDANCE_HEADINGS) {
    if (n === h) return '';
    if (n.startsWith(h + ' ')) return n.slice(h.length + 1);
  }
  return n;
}

/**
 * `rawText` (optional) is the text before normalize, so a highlight across several list items can be
 * compared line by line: every line in the step → 'exact', at least 2 lines → 'partial'.
 */
export function pathStepMatch(needle, info, rawText = null) {
  const lines = htmlLines(info).map(normalize).filter(Boolean);
  const full = lines.join(' ');
  needle = stripGuidanceHeading(needle || '');
  if (!needle || !full) return null;
  const needleLines = String(rawText ?? '')
    .split(/\r?\n/)
    .map(normalize)
    .filter((l) => l && !GUIDANCE_HEADINGS.includes(l));
  if (needleLines.length >= 2) {
    const hits = needleLines.filter((l) => lines.includes(l)).length;
    if (hits === needleLines.length) return 'exact';
    if (hits >= 2) return 'partial';
  }
  if (full === needle || (needle.length >= 4 && lines.includes(needle))) return 'exact';
  if (needle.length >= MIN_PATH_NEEDLE && /\s/.test(needle) && full.includes(needle)) return 'partial';
  // Selection ran past the guidance (e.g. it includes the "Guidance for Success" heading).
  if (full.length >= MIN_PATH_NEEDLE && full.length / needle.length >= 0.5 && needle.includes(full)) return 'partial';
  return null;
}

/**
 * The path a step belongs to. Step DeveloperNames seen live (Nov 2026):
 * "X<num>_<picklist value Id 01J…>_<record type Id 012… or null>_<Object>_<field without __c>",
 * the older "<Object>_<record type or null>_<field>_<01J…>_<num>", and for a custom object the object's
 * Id instead of its name, cut at 80 characters (dev org: "X…_01J…_012…_01I…_SFTL_Stat" for SFTL_Status__c).
 * A record type has one path, so its Id alone names the path. With no record type, the object (name, or
 * Id from sfApi's SobjectId) and the field (its start, when the name was cut) must match.
 */
export function pathOfStep(dn, paths = [], objects = []) {
  dn = String(dn || '');
  const cut = dn.length >= 80;
  const parts = /_01J[A-Za-z0-9]{12,15}_(012[A-Za-z0-9]{12,15}|null)_(.+)$/.exec(dn);
  const hits = (paths || []).filter((p) => {
    const field = String(p.SobjectProcessField || '').replace(/__c$/, '');
    const rts = p.RecordTypeId ? [p.RecordTypeId, p.RecordTypeId.slice(0, 15)] : ['null'];
    if (rts.some((rt) => dn.endsWith(`_${rt}_${p.SobjectType}_${field}`) || dn.startsWith(`${p.SobjectType}_${rt}_${field}_`))) return true;
    if (!parts) return false;
    const [, rt, rest] = parts;
    if (rt !== 'null') return !!p.RecordTypeId && id15(rt) === id15(p.RecordTypeId);
    if (p.RecordTypeId) return false;
    return [p.SobjectType, p.SobjectId && id15(p.SobjectId)].filter(Boolean).some((o) => {
      const full = `${o}_${field}`;
      return rest === full || (cut && rest.length > o.length + 1 && full.startsWith(rest));
    });
  });
  const path = hits.find((p) => p.IsActive) || hits[0] || null;
  if (path) return { path, object: path.SobjectType, field: path.SobjectProcessField };
  // No path data: read object and field from the name itself.
  const old = /^(.+?)_(?:012[A-Za-z0-9]{12,15}|null)_(.+?)_01J[A-Za-z0-9]{12,15}_\d+$/.exec(dn);
  if (old) return { path: null, object: old[1], field: old[2] };
  const rest = parts?.[2];
  if (!rest) return { path: null, object: null, field: null };
  // A custom object's Id (01I…) is not a name to show: keep only a field name that was not cut.
  const byId = /^01I[A-Za-z0-9]{12}(?:_(.*))?$/.exec(rest);
  if (byId) return { path: null, object: null, field: byId[1] && !cut ? byId[1] : null };
  const obj = (objects || [])
    .map((o) => o.name)
    .filter((n) => rest.startsWith(n.replace(/__c$/, '') + '_'))
    .sort((a, b) => b.length - a.length)[0];
  if (obj) return { path: null, object: obj, field: rest.slice(obj.replace(/__c$/, '').length + 1) };
  const i = rest.indexOf('_');
  return i > 0 ? { path: null, object: rest.slice(0, i), field: rest.slice(i + 1) } : { path: null, object: rest, field: null };
}

/**
 * The Go to translation target of a path step's guidance: Translation Workbench → Path Step Rich Text. The grid's
 * master cell holds the raw Info HTML (checked live: every row equals Info exactly).
 */
export function pathStepGoto(org, step) {
  const lines = htmlLines(step.Info);
  return { ...workbench(org, { component: 'Path Step Rich Text' }).goto, rows: [step.Info, lines.join(' ')], rowMatch: 'richText', rowLabel: truncate(lines[0], 80) };
}

function pathStepResult(org, step, where, describes, confidence, translated = false) {
  const lines = htmlLines(step.Info);
  // The guidance as the user sees it: its translation when that is the text pointed at (issue #82).
  const shown = translated ? htmlLines(step.translation) : lines;
  const d = describes.find((x) => x.name === where.object);
  const fieldName = where.field || '';
  const f = d?.fields?.find((x) => x.name === fieldName || x.name === `${fieldName}__c`);
  const objectLabel = d?.label || (org.objects || []).find((o) => o.name === where.object)?.label || where.object;
  const fieldLabel = f?.label || fieldName.replace(/__c$/, '').replace(/_/g, ' ');
  const pathName = where.path?.MasterLabel || where.path?.DeveloperName || null;
  const where2 = [objectLabel, fieldLabel].filter(Boolean).join(' › ');
  const base = workbench(org, { component: 'Path Step Rich Text' });
  const notes = [];
  if (where.path && where.path.IsActive === false) notes.push('This path is inactive.');
  if (step.Language && org.defaultLanguage && step.Language !== org.defaultLanguage) notes.push(`This guidance is written in ${languageName(step.Language)}.`);
  if (translated) notes.push(`This is the ${languageName(org.userLanguage) || 'translated'} translation of this guidance. Translation Workbench lists the row by its master text.`);
  if (isDefaultLanguage(org)) notes.push(`Master text: Setup → Path Settings → ${pathName || `the path for ${where2 || 'this step'}`} → Edit → the step's Guidance for Success.`);
  return {
    key: `path:${step.Id || step.DeveloperName}`,
    confidence,
    title: pathName ? `Path guidance: ${pathName}${where2 ? ` (${where2})` : ''}` : `Path guidance${where2 ? `: ${where2}` : ''}`,
    subtitle: `"${truncate(shown.join(' '), 100)}"`,
    ...base,
    steps: [
      ...base.steps,
      `Find the row that starts with "${truncate(step.Info, 50)}". The list shows the raw HTML; the text starts "${truncate(lines[0], 60)}".`,
      'Double-click its translation cell. The whole guidance block is one translation: keep its formatting (lists, bold, links).',
    ],
    goto: pathStepGoto(org, step),
    copy: step.DeveloperName,
    notes,
  };
}

const id15 = (id) => String(id || '').slice(0, 15);
const MASTER_RECORD_TYPE = '012000000000000';

/**
 * Active paths of `object` that a record of that object shows. A path belongs to one record type
 * (e.g. Retail_Path → Retail, Design_Path → Design), so a record shows
 * only its own record type's path. record.recordTypeId: undefined = not known (every active path),
 * null = no record type (master). A record type without its own path falls back to a path with no
 * record type.
 */
export function pathsForRecord(paths, object, record) {
  const active = (paths || []).filter((p) => p.IsActive !== false && p.SobjectType === object);
  if (!record || record.object !== object || record.recordTypeId === undefined) return active;
  const rt = id15(record.recordTypeId);
  if (rt && rt !== MASTER_RECORD_TYPE) {
    const own = active.filter((p) => p.RecordTypeId && id15(p.RecordTypeId) === rt);
    if (own.length) return own;
  }
  return active.filter((p) => !p.RecordTypeId || id15(p.RecordTypeId) === MASTER_RECORD_TYPE);
}

/** False when the record type of the open record is known and this path is not the one it shows. */
export function pathAppliesToRecord(p, record, paths) {
  if (!p || !record || record.object !== p.SobjectType || record.recordTypeId === undefined) return true;
  return pathsForRecord(paths, p.SobjectType, record).includes(p);
}

const recordTypeName = (describes, object, rtId) =>
  describes.find((d) => d.name === object)?.recordTypeInfos?.find((rt) => rt.recordTypeId && id15(rt.recordTypeId) === id15(rtId))?.name || null;

/**
 * Pointed inside the guidance of the path this record shows (record type known): a word or short phrase
 * of that guidance (R-34: "information") is that guidance, even below MIN_PATH_NEEDLE.
 */
function inOwnPathGuidance(org, step, needle, areas, record) {
  if (!areas.has('pathGuidance') || !record || record.recordTypeId === undefined) return false;
  const n = stripGuidanceHeading(needle);
  if (n.length < 3) return false;
  const where = pathOfStep(step.DeveloperName, org.paths, org.objects);
  if (!where.path || where.path.SobjectType !== record.object) return false;
  if (!pathsForRecord(org.paths, record.object, record).includes(where.path)) return false;
  const inText = (html) => wordContains(htmlLines(html).map(normalize).filter(Boolean).join(' '), n);
  if (inText(step.Info)) return 'master';
  return step.translation && inText(step.translation) ? 'translated' : false;
}

/**
 * How a text matches one path step: its master text (Info) or, viewing another language, its translation
 * (step.translation, sfApi.withPathStepTranslations), by the same whole-text-or-whole-line rule. An exact
 * match wins; the master text wins a tie (issue #82). { mt: 'exact' | 'partial' | null, translated }.
 */
function pathStepHit(step, needle, rawText) {
  const master = pathStepMatch(needle, step.Info, rawText);
  const tr = step.translation && master !== 'exact' ? pathStepMatch(needle, step.translation, rawText) : null;
  return tr && (tr === 'exact' || !master) ? { mt: tr, translated: true } : { mt: master, translated: false };
}

function pathResults(org, needle, areas, describes, add, rawText, record) {
  const pageObjects = new Set(describes.map((d) => d.name));
  const steps = (org.pathSteps || []).map((step) => {
    const { mt: direct, translated } = pathStepHit(step, needle, rawText);
    const word = !direct && inOwnPathGuidance(org, step, needle, areas, record);
    return { step, direct, word: !!word, translated: direct ? translated : word === 'translated' };
  });
  // A word in the guidance of several steps: the page shows one of them, so confirm none.
  const wordSteps = steps.filter((s) => s.word).length;
  for (const { step, direct, word, translated } of steps) {
    const mt = direct || (word ? 'exact' : null);
    if (!mt) continue;
    if (word && wordSteps > 1) {
      const r = pathStepResult(org, step, pathOfStep(step.DeveloperName, org.paths, org.objects), describes, 'exact', translated);
      r.notes = ['These words are in the guidance of several steps of this path.', ...r.notes];
      add(r);
      continue;
    }
    const where = pathOfStep(step.DeveloperName, org.paths, org.objects);
    // A path for another object can share a line ("Who else reviews the sketch?"): never confirm it.
    const otherObject = where.object && pageObjects.size && !pageObjects.has(where.object);
    // A path of another record type is not on this page (bug: Design Path guidance confirmed on a Retail Opportunity).
    const otherRecordType = !otherObject && where.path && !pathAppliesToRecord(where.path, record, org.paths);
    let confidence = mt;
    if (!otherObject && !otherRecordType && (areas.has('pathGuidance') || (areas.has('path') && mt === 'exact'))) confidence = 'confirmed';
    else if (otherObject) confidence = 'partial';
    const r = pathStepResult(org, step, where, describes, confidence, translated);
    if (otherRecordType) {
      const rtName = recordTypeName(describes, where.path.SobjectType, where.path.RecordTypeId);
      r.notes = [`This guidance is for ${rtName ? `record type ${rtName}` : 'another record type'}, not this record.`, ...r.notes];
    }
    add(r);
  }
}

// ---------- hint-only results (from page metadata, no text match needed) ----------

/**
 * Text in a running flow. pageComponent.flow (background.js: the page's Flow component and the flow's active
 * version, sfApi.loadFlowScreens) and the org-wide flows (orgIndex.js) hold every text Translation Workbench → Flow
 * translates. flowTexts (reportFlows.js) names each one as the Missing translations report does and gives the same
 * Go to translation target. Viewing another language, `flow.translations` ({ language, entry }, background.js) holds
 * the flow's translated texts in it, so a translated text finds its card too. Without the flow, the card names
 * what is known and never uses an instruction as a row name.
 */
/**
 * How the text matches a flow text. Rich text (display text, help text, messages) counts as 'exact' only for the
 * whole text or one whole line (paragraph, list item) of it, the rule path guidance uses; a phrase inside a line
 * is 'partial' ("Next" in "<p>Click Next to continue.</p>").
 */
function flowTextMatch(needle, text) {
  if (!needle || !text) return null;
  if (!/</.test(text)) return matchType(needle, text);
  const lines = htmlLines(text).map(normalize).filter(Boolean);
  const full = lines.join(' ');
  if (!full) return null;
  if (full === needle || (needle.length >= 4 && lines.includes(needle))) return 'exact';
  return matchType(needle, full) ? 'partial' : null;
}

/** Salesforce's own flow navigation button names (English), normalized. */
const FLOW_NAV_DEFAULTS = new Set(['next', 'previous', 'finish', 'pause']);

/** A screen's own footer button labels (and their translations in the language viewed). */
const FOOTER = ['Next or Finish Button Label', 'Back Button Label', 'Pause Button Label'];

/** The flow's texts (flowTexts), with the translations of the language viewed when the newest version was read. */
function textsOf(flow) {
  if (!flow?.name) return [];
  const entry = flow.newest !== false ? flow.translations?.entry || null : null;
  // `label` is the flow's; the Version Label is the version's own (versionLabel, when read).
  return flowTexts({ flow, master: { ...flow, label: flow.versionLabel ?? flow.label }, translation: entry });
}

/**
 * The flow's navigation bar (Next, Previous, Finish, Pause): Salesforce text, unless a screen sets its
 * own label for that button (FlowScreen backButtonLabel, nextOrFinishButtonLabel, pauseButtonLabel).
 */
function flowNavigationResult(flow, needle) {
  const own = textsOf(flow).some((t) => FOOTER.includes(t.kind) && [t.text, t.translation].some((l) => l && normalize(l) === needle));
  if (own) return null;
  return salesforceTextResult('sfdctext:flowNavigation', flow ? 'confirmed' : 'context', {
    subtitle: 'A button in the flow\'s navigation bar (Next, Previous, Finish, Pause)',
    steps: ['To show different text: in Flow Builder, open the screen → Configure Footer → set a custom label for the button.'],
  });
}

/** The flow text this text is: { t, exact, translated }, the master text first, an exact match over a partial one. */
function flowTextHit(texts, needle) {
  let hit = null;
  for (const t of texts) {
    for (const [value, translated] of [[t.text, false], [t.translation, true]]) {
      const mt = flowTextMatch(needle, value);
      if (mt === 'exact' ? !hit?.exact : mt && !hit) hit = { t, exact: mt === 'exact', translated };
    }
  }
  return hit;
}

/** The Translation Workbench → Flow picks of a flow text (its goto.flow), as click-path steps. */
function flowSteps(f) {
  return [
    f.type && `Flow Type: ${f.type}`,
    `Flow: ${f.label}`,
    `Flow Component: ${f.component}`,
    f.version != null ? `Flow Version: ${f.version}` : f.component === 'Screen Info' && 'Flow Version: the newest version',
    f.screen && `Screen: ${f.screen}`,
    f.screenComponent && `Screen Component: ${f.screenComponent}`,
    f.aspect && `Aspect: ${f.aspect}`,
  ].filter(Boolean);
}

/** "Flow SFTL Intake, active version 2" for a card. */
function flowVersionText(flow) {
  const label = `Flow ${flow.label || flow.name}`;
  if (flow.version == null) return label;
  return flow.active === false ? `${label}, version ${flow.version} (not active)` : `${label}, active version ${flow.version}`;
}

/** The card of one flow text. `where`: the start of its first note ("The flow on this page is X; "), or ''. */
function flowTextCard(org, flow, hit, text, where) {
  const { t } = hit;
  const base = workbench(org, { component: 'Flow' });
  // The element: "Pick_Screen.Serial_Number" of "Intake.Pick_Screen.Serial_Number: Help Text".
  const element = t.name.slice(flow.name.length + 1, t.name.lastIndexOf(': '));
  const of = element ? `${element} in the flow ${flow.label || flow.name}` : `the flow ${flow.label || flow.name}`;
  const lead = where ? `${where}this text` : 'This text';
  const notes = [hit.exact ? `${lead} is the ${t.kind} of ${of}.` : `${lead} and the ${t.kind} of ${of} share words.`];
  if (hit.translated) notes.push(`"${truncate(text, 80)}" is the ${languageName(flow.translations?.language)} translation. Translation Workbench lists the row by its master text: "${t.goto.rowLabel}".`);
  return {
    key: `flow:${t.name}`,
    confidence: hit.exact ? 'confirmed' : 'partial',
    title: `Flow text: ${t.kind}`,
    subtitle: `${flowVersionText(flow)} · ${t.name}`,
    ...base,
    steps: [...base.steps, ...flowSteps(t.goto.flow), `Find the row: ${t.goto.rowLabel}`],
    goto: t.goto,
    url: SETUP.workbench,
    copy: t.goto.flow.screenComponent || t.goto.rowLabel,
    // Check this page (pageCheck.js): the master text and its translation in the language viewed.
    flowText: { master: t.text, translation: t.translation },
    // The version read has no newer one: a save (Translations file, the newest version only) changes this version's
    // text (workbenchEdit.js workbenchTarget, issue #12).
    flowNewest: flow.newest === true,
    flowVersion: Number.isInteger(flow.version) ? flow.version : null,
    notes,
  };
}

function flowResult(org, pc, text, hints = {}) {
  const flow = pc?.flow || null;
  const flowName = flow?.label || pc?.props?.flowName || null;
  const needle = normalize(text);
  if ((hints.tags || []).some((t) => /^flowruntime-navigation-bar/.test(t))) {
    const nav = flowNavigationResult(flow, needle);
    if (nav) return nav;
  }
  const hit = flowTextHit(textsOf(flow), needle);
  if (!hit) {
    const base = workbench(org, { component: 'Flow' });
    return {
      key: 'area:flow',
      confidence: 'context',
      title: 'Flow screen text',
      subtitle: flowName ? `You pointed at text in the running flow ${flowName}` : 'You pointed at text in a running flow',
      ...base,
      steps: [...base.steps, flowName ? `Flow: ${flowName}` : 'Flow: the flow on this page', 'Flow Component: Screen Component, then the screen and the component that shows this text'],
      goto: { ...base.goto, rows: text ? [text] : [], flow: flowName ? { label: flowName, name: pc?.props?.flowName || null } : null },
      url: SETUP.workbench,
      notes: ['Flow labels referencing {!$Label...} are translated in Custom Labels instead.'],
    };
  }
  return flowTextCard(org, flow, hit, text, `The flow on this page is ${flowName}; `);
}

function hintResults(org, hints, describes, areas, text, pageHandled = false, pageComponent = null, defaultTab = false) {
  const out = [];
  const objLabel = (o) => describes.find((d) => d.name === o)?.label || o;

  for (const raw of hints.selectionNames || []) {
    const sn = parseSelectionName(raw);
    if (!sn) continue;
    if (sn.kind === 'CustomButton') {
      out.push({
        key: `btn:${sn.object}.${sn.name}`,
        confidence: 'confirmed',
        title: `Custom button/link ${sn.object}.${sn.name}`,
        subtitle: 'Found in page metadata',
        // The grid's first column shows the label (A-12): name the row by it, API name in brackets.
        ...workbench(org, { component: 'Button and Link Label', object: sn.object, objectLabel: objLabel(sn.object), row: text ? `${text} (${sn.name})` : sn.name, rows: [sn.name, text], pkg: namespaceOf(sn.name) }),
        copy: sn.name,
        notes: [],
      });
    } else if (sn.kind === 'StandardButton') {
      out.push(salesforceTextResult(`stdbtn:${sn.object}.${sn.name}`, 'confirmed', {
        subtitle: `Standard button ${sn.name}`,
        steps: ['To show different text, replace it with a custom button or quick action, then translate that.'],
        url: SETUP.objectDetails(sn.object || ''),
        copy: sn.name,
      }));
    } else if (sn.kind === 'QuickAction' && sn.object === 'FeedItem') {
      // Salesforce's own feed actions (FeedItem.ContentNote "New Note"; also TextPost, LinkPost,
      // PollPost, QuestionPost). QuickActionDefinition has no row for them, so TW → Action does not list them.
      out.push(standardActionResult('FeedItem', sn.name, 'confirmed'));
    } else if (sn.kind === 'QuickAction' && (!sn.object || sn.object === 'Global') && isStandardGlobalAction(org, sn.name)) {
      // Standard global actions (Global.NewContact, NewTask, NewCase, LogACall) are not in TW → Action.
      out.push(standardActionResult('Global', globalActionName(org, sn.name), 'confirmed'));
    } else if (sn.kind === 'QuickAction') {
      const name = sn.object ? `${sn.object}.${sn.name}` : sn.name;
      const r = quickActionResult(org, sn.object || 'Global', sn.object ? objLabel(sn.object) : 'Global', { name, label: text }, 'confirmed');
      // An object action missing from that object's loaded action list is not proven to be in TW → Action.
      const d = describes.find((x) => x.name === sn.object);
      if (sn.object !== 'Global' && d?.quickActions?.length && !d.quickActions.some((q) => q.name === name)) {
        r.confidence = 'exact';
        r.notes = [`${name} is not in the ${d.label} action list. It is a Salesforce standard action.`, ...r.notes];
      }
      out.push(r);
    }
  }

  const obj = contextObjects([], hints)[0] || describes[0]?.name;
  if (areas.has('layoutSection')) {
    // A heading in the path means the header itself was clicked (not blank space in the section):
    // rank it above a field that happens to share the name (bug: "Demo Team" header → field card).
    const onHeader = (hints.tags || []).some((t) => /^h[1-6]$/.test(t));
    // Another language: the Layout Section tree lists sections by their master name (the section's
    // translation in CustomObjectTranslation, background.js); the name you pointed at is its translation.
    const tr = !isDefaultLanguage(org) && text ? (org.sectionTranslations || []).filter((s) => normalize(s.label) === normalize(text)) : [];
    const masters = [...new Set(tr.map((s) => s.section))];
    out.push({
      key: 'area:layoutSection',
      confidence: onHeader ? 'confirmed' : 'context',
      title: 'Page layout section header',
      subtitle: masters.length ? `You pointed at a record page section header: "${text}"` : 'You pointed at a record page section header',
      ...workbench(org, { component: 'Layout Section', object: obj, objectLabel: obj ? objLabel(obj) : null, row: masters.join(' / ') || text || 'the section name', ...(masters.length ? { rows: [...masters, text] } : {}) }),
      notes: [
        ...(masters.length ? [`Master name of this section: "${masters.join('", "')}" (${languageName(org.defaultLanguage)}).`] : []),
        'The same section name can be in several page layouts. Go to translation opens every layout and lists each copy.',
        'If the section comes from a Dynamic Forms field section, the label is set in Lightning App Builder and is not translatable there.',
      ],
    });
  }
  if (areas.has('flow')) out.push(flowResult(org, pageComponent, text, hints));
  // Tab title read from the page metadata: that answer replaces the generic card.
  if (areas.has('lightningPageTab') && !pageHandled && !defaultTab) {
    out.push({
      key: 'area:lightningPageTab',
      source: SOURCE.NOT_TRANSLATABLE,
      confidence: 'context',
      title: 'Lightning page tab label',
      subtitle: 'Set in Lightning App Builder',
      steps: [
        'Standard tab names (Details, Related, Activity) are translated by Salesforce.',
        'A custom tab label typed in Lightning App Builder is not translated.',
        'Fix: create a Custom Label and set the tab label to {!$Label.c.Your_Label}.',
      ],
      url: SETUP.customLabels,
      notes: [],
    });
  }
  if (areas.has('relatedList') && !pageHandled) {
    const base = workbench(org, { component: 'Custom Field', objectLabel: 'the child object', aspect: 'Related List Label', row: text || 'the lookup field' });
    out.push({
      key: 'area:relatedList',
      confidence: 'context',
      title: 'Related list title',
      subtitle: 'Comes from the lookup field that links the two objects',
      ...base,
      // The child object is not known here: auto-fill leaves Object for you (B-10: it kept the parent).
      goto: { ...base.goto, objectLabel: null, rows: text ? [text] : [] },
      notes: ['For standard relationships, the title is the plural object name: use Rename Tabs and Labels.'],
    });
  }
  if (areas.has('richText')) {
    out.push({
      key: 'area:richText',
      source: SOURCE.NOT_TRANSLATABLE,
      confidence: 'confirmed',
      title: 'Rich text typed in Lightning App Builder',
      subtitle: 'Text of a Rich Text component on this Lightning page',
      steps: [
        'The text of a Rich Text component is typed in Lightning App Builder. Salesforce does not translate it.',
        'To translate it, an admin replaces the component with one that shows a Custom Label (for example a custom Lightning component that reads $Label), then translates that label.',
        'Or: one Rich Text component per language, each with a Component Visibility filter on the user\'s Language.',
      ],
      url: SETUP.customLabels,
      notes: [],
    });
  }
  if (areas.has('customComponent')) {
    const names = [...(hints.tags || []).filter((t) => /^c-/.test(t)), ...(hints.auraCustom || [])];
    out.push({
      key: 'area:customComponent',
      source: SOURCE.NOT_TRANSLATABLE,
      confidence: 'context',
      title: `Custom component: ${[...new Set(names)].slice(0, 3).join(', ')}`,
      subtitle: 'Developer-built component',
      steps: [
        'If a Custom Label result is listed above, translate that label.',
        'If not, the text is hardcoded. A developer must move it into a Custom Label.',
      ],
      url: SETUP.customLabels,
      notes: [],
    });
  }
  return out;
}

// ---------- main entry ----------

/** True when the click happened on a Salesforce Setup page (Lightning Setup or a classic Setup frame). */
export function isSetupPage(urls = []) {
  return urls.filter(Boolean).some((u) => {
    try {
      const { host, pathname } = new URL(u);
      if (/\.salesforce-setup\.com$/.test(host)) return true;
      if (pathname.startsWith('/lightning/setup/')) return true;
      return /\.my\.salesforce\.com$/.test(host) && /^\/(i18n|setup|ui\/setup|_ui\/common|01j|p\/setup)\b/.test(pathname);
    } catch {
      return false;
    }
  });
}

function setupTextResult() {
  return salesforceTextResult('setup:builtin', 'context', {
    steps: ['To see it in another language, change your personal language: your profile picture → Settings → Language & Time Zone.'],
  });
}

// Lightning App Builder components whose text the page metadata holds, by componentName.
// prop: the componentInstanceProperty with the shown text (sfApi.js reads the same table).
export const PAGE_COMPONENT_KINDS = {
  'flexipage:fieldSection': { prop: 'label', what: 'Field section label', part: 'section', field: 'Label' },
  'lst:dynamicRelatedList': { prop: 'relatedListLabel', what: 'Related list label', part: 'related list', field: 'Related List Label' },
  'flexipage:tab': { prop: 'title', what: 'Tab label', part: 'tab', field: 'Label' },
  // Classic related list component: no label property, only relatedListApiName.
  'force:relatedListSingleContainer': { prop: 'relatedListLabel', what: 'Related list label', part: 'related list', field: 'Related List Label' },
};
const RELATED_LIST_COMPONENTS = new Set(['lst:dynamicRelatedList', 'force:relatedListSingleContainer']);
const pcKind = (pc) => PAGE_COMPONENT_KINDS[pc.component] || { prop: 'label', what: 'Component label', part: 'component', field: 'Label' };

/** Label typed as plain text in Lightning App Builder: never translated. */
function builderTextResult(org, pc) {
  const kind = pcKind(pc);
  const same = (org.customLabels || []).find((l) => normalize(l.Value) === normalize(pc.label) && !l.NamespacePrefix);
  const ref = `{!$Label.c.${same ? same.Name : 'Your_Label'}}`;
  return {
    key: `builder:${pc.page}.${pc.id}`,
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'confirmed',
    title: `${kind.what} typed in Lightning App Builder`,
    subtitle: `"${pc.label}" on the Lightning page ${pc.page}`,
    steps: [
      'This label is plain text, so Salesforce never translates it.',
      same ? `Custom label ${same.Name} already has this text. Add its translations if needed.` : 'Setup → Custom Labels → New: create a label with this text, then add its translations.',
      `Lightning App Builder → ${pc.page} → click the ${kind.part} → set ${kind.field} to ${ref} → Save.`,
      ...relatedListFallbackStep(org, pc),
    ],
    url: same ? SETUP.customLabel(same.Id) : SETUP.customLabels,
    copy: ref,
    notes: [],
  };
}

/**
 * The child object whose lookup field names a related list: { name, label }. The describe of the parent names a
 * custom lookup on Activity "LookedUpFromActivity"; the field, its translations and the Workbench rows are on
 * Activity (dev org, Dec 2026: a save to LookedUpFromActivity cannot be read back).
 */
function relatedListObject(org, c) {
  if (c.childSObject === 'LookedUpFromActivity') return { name: 'Activity', label: 'Activity' };
  return { name: c.childSObject, label: c.objectLabel || (org.objects || []).find((o) => o.name === c.childSObject)?.label || c.childSObject };
}

/**
 * A related list whose label was typed (e.g. a Dynamic Related List "Demo Parts"
 * on an Opportunity page): with the label cleared, the list shows its standard title, which is translated.
 */
function relatedListFallbackStep(org, pc) {
  if (!RELATED_LIST_COMPONENTS.has(pc.component)) return [];
  const api = String(pc.props?.relatedListApiName || '');
  const c = pc.child;
  if (c?.childSObject && c.field) {
    const { name: object, label: objectLabel } = relatedListObject(org, c);
    // A managed package's lookup field (acme__…) is translated in Workbench → Override.
    const pkg = namespaceOf(c.field, org.namespace);
    const tool = pkg ? `Translation Workbench → Override (package ${pkg})` : 'Translation Workbench';
    return [
      `Or clear the ${pcKind(pc).field} → Save: the list then shows the Related List Label of the lookup field ${c.fieldLabel || c.field} on ${objectLabel} (${object}.${c.field}), which is translated in ${tool} → Custom Field → ${objectLabel} → Related List Label.`,
    ];
  }
  if (api && !/__r$/.test(api)) {
    return [`Or clear the ${pcKind(pc).field} → Save: the list then shows its standard title (${api}). An object's plural name there is translated in Rename Tabs and Labels; other standard titles are Salesforce text.`];
  }
  return [];
}

const LABEL_REF = /^\{!\$Label\.(?:([A-Za-z0-9_]+)\.)?([A-Za-z0-9_]+)\}$/;
// Salesforce's own name for a standard section, stored in the page as a token (seen live:
// "@@@SFDCOpportunity_InformationSFDC@@@"). Salesforce shows and translates it itself.
const SFDC_TOKEN = /^@@@SFDC(.+)SFDC@@@$/;
// Salesforce's own tab names (Details, Related, Chatter...): "Standard.Tab.detail".
const STANDARD_TAB = /^Standard\.Tab\.([A-Za-z0-9_]+)$/;

function standardNameResult(org, pc, name) {
  const kind = pcKind(pc);
  return {
    ...salesforceTextResult(`sfdcname:${pc.page}.${pc.id}`, 'confirmed'),
    subtitle: `Standard ${kind.part} name "${name}" on the Lightning page ${pc.page} (stored as ${pc.label})`,
    steps: [
      SALESFORCE_TEXT.step,
      `To show different text: create a custom label, then Lightning App Builder → ${pc.page} → click the ${kind.part} → set ${kind.field} to {!$Label.c.Your_Label} → Save, and translate that label.`,
    ],
    url: SETUP.customLabels,
    copy: pc.label,
    notes: [],
  };
}

/**
 * The record page Salesforce provides when an object has no Lightning record page of its own (#63). Checked live in
 * the dev org (Dec 2026, Opportunity, Case, Contact): the page tag is
 * "forcegenerated-flexipage_opportunity_rec_l_opportunity__view_js___lmt___946684800000" (no FlexiPage has that name)
 * and its tabs are activityTabTab, detailTabTab, collaborateTabTab, relatedListTabTab / relatedListsTabTab.
 */
const DEFAULT_RECORD_PAGE = /^forcegenerated-flexipage_[a-z0-9_]+_rec_l_[a-z0-9_]+__view_js___lmt___946684800000$/;
const DEFAULT_PAGE_TAB = /^(activity|detail|collaborate|relatedLists?)TabTab$/;

function onDefaultRecordPage(hints) {
  return DEFAULT_RECORD_PAGE.test(hints.flexipage || '') || (hints.componentIds || []).some((id) => DEFAULT_PAGE_TAB.test(id));
}

/** A tab on Salesforce's own record page: in French Activité, Détails, Associé (checked live). */
function defaultPageTabResult() {
  return salesforceTextResult('sfdcname:defaultPageTab', 'confirmed', {
    subtitle: 'Tab of the record page Salesforce provides (this object has no Lightning record page of its own)',
    steps: ['To show different text: build a record page in Lightning App Builder, set the tab label to {!$Label.c.Your_Label}, then translate that custom label.'],
    url: SETUP.customLabels,
  });
}

/** A custom label with the same words as a Salesforce standard name: a coincidence, never the source. */
function demoteSameTextLabels(results, why) {
  for (const r of results) {
    if (r.source !== SOURCE.CUSTOM_LABEL || r.confidence === 'partial') continue;
    r.confidence = 'exact';
    r.notes = [`Same words only: ${why}`, ...(r.notes || [])];
  }
}

// A related list read from the page metadata names its page; one in the standard Related Lists component
// is known by its title link only (background.js, page: null).
const onPage = (pc) => (pc.page ? ` on the Lightning page ${pc.page}` : ' in the Related Lists component');

/**
 * Related list with no label of its own (Files = AttachedContentDocuments, Account Team,
 * Opportunities). A custom relationship (…__r) keeps the generic Translation Workbench card.
 */
function standardRelatedList(org, results, add, pc) {
  const api = String(pc.props?.relatedListApiName || '');
  if (/__r$/.test(api)) return customRelatedList(org, results, add, pc);
  if (!api) return false;
  // Object-backed lists (Opportunities, Contacts, Cases) show the object's plural name.
  const obj = results.find((r) => r.key.startsWith('object:') && r.confidence !== 'partial');
  if (obj) {
    obj.confidence = 'confirmed';
    obj.notes = [`Standard related list ${api}: its title is the object's plural name.`, ...(obj.notes || [])];
  } else {
    add({
      ...salesforceTextResult(`stdlist:${api}`, 'confirmed'),
      subtitle: `Standard related list ${api}${onPage(pc)}`,
      steps: [
        SALESFORCE_TEXT.step,
        `To show different text: in Lightning App Builder → ${pc.page || 'this record page'}, use a Dynamic Related List – Single and set its Related List Label to {!$Label.c.Your_Label}, then translate that label.`,
      ],
      url: SETUP.customLabels,
      copy: api,
      notes: [],
    });
  }
  demoteSameTextLabels(results, 'this related list title comes from Salesforce, not from a custom label.');
  return true;
}

/**
 * Related list of a custom lookup (…__r) with no label of its own: the title is the lookup field's
 * Related List Label on the child object. pc.child comes from background.js (parent describe
 * childRelationships + child describe). Without it the generic card stays.
 */
function customRelatedList(org, results, add, pc) {
  const c = pc.child;
  if (!c?.childSObject || !c.field) return false;
  const { name: object, label: objectLabel } = relatedListObject(org, c);
  const fieldLabel = c.fieldLabel || c.field;
  // Another language: the Workbench row is the field's master label (master describe of the child object).
  const masterLabel = isDefaultLanguage(org) ? null : masterField(org, c.childSObject, c.field)?.label || null;
  // A person account's Contact lookup (Account.Parent__pc): its Related List Label is on Contact, Parent__c (#136).
  const own = ownerField(org, { name: object, label: objectLabel }, { name: c.field, label: fieldLabel });
  const api = own.f.name;
  const row = isDefaultLanguage(org) ? fieldLabel : labelAndApi(masterLabel || fieldLabel, api);
  add({
    key: `rellist:${own.d.name}.${api}`,
    confidence: 'confirmed',
    title: `Related list label of ${object}.${c.field}`,
    subtitle: `${pc.props.relatedListApiName}${onPage(pc)}`,
    ...workbench(org, { component: 'Custom Field', object: own.d.name, objectLabel: own.d.label, aspect: 'Related List Label', row, rows: [masterLabel, fieldLabel, api], pkg: namespaceOf(c.field) }),
    copy: `${object}.${c.field}`,
    notes: [
      `The title comes from the lookup field ${fieldLabel} on ${objectLabel}: its Related List Label.`,
      ...(own.person ? [personNote(own)] : []),
      objectManagerNote(org, 'Master text', { name: object, label: objectLabel }, { name: c.field, label: fieldLabel }, 'Edit → Related List Label'),
    ],
  });
  demoteSameTextLabels(results, 'this related list title comes from a lookup field, not from a custom label.');
  return true;
}

/** Returns true when the component's text was explained (so generic area cards are not needed). */
function applyPageComponent(org, results, add, pc) {
  const text = String(pc.label ?? '').trim();
  const kind = pcKind(pc);
  if (!text && RELATED_LIST_COMPONENTS.has(pc.component)) return standardRelatedList(org, results, add, pc);
  // No text set: the generic cards still apply.
  if (!text && pc.component !== 'flexipage:fieldSection') return false;
  const token = SFDC_TOKEN.exec(text);
  const std = STANDARD_TAB.exec(text);
  if (token || std) {
    const name = token ? token[1].replace(/_/g, ' ') : std[1];
    add(standardNameResult(org, pc, name));
    demoteSameTextLabels(results, `this ${kind.part} shows a Salesforce standard name (${text}), not a custom label.`);
    return true;
  }
  const m = LABEL_REF.exec(text);
  if (!m) {
    add(builderTextResult(org, pc));
    return true;
  }
  const ns = m[1] && m[1] !== 'c' && m[1] !== org.namespace ? m[1] : null;
  const label = (org.customLabels || []).find((l) => l.Name === m[2] && (l.NamespacePrefix || null) === ns);
  if (!label) {
    add({ ...builderTextResult(org, pc), title: `${kind.what} uses a custom label that was not found`, subtitle: `${pc.label} on ${pc.page}` });
    return true;
  }
  let r = results.find((x) => x.key === `label:${label.Id}`);
  if (!r) {
    r = customLabelResult(org, label, 'confirmed', (org.labelTranslations || []).filter((t) => t.ExternalStringId === label.Id));
    add(r);
  }
  r.confidence = 'confirmed';
  r.notes = [`Confirmed: this ${kind.part}'s label in Lightning App Builder is ${pc.label} (page ${pc.page}).`, ...(r.notes || [])];
  return true;
}

function confirmPathValues(org, describes, results, record) {
  const paths = describes.flatMap((d) => pathsForRecord(org.paths, d.name, record));
  const hitsOf = (p) => results.filter((r) => r.key.startsWith(`picklist:${p.SobjectType}.${p.SobjectProcessField}.`) && r.confidence === 'exact');
  const withHits = paths.filter((p) => hitsOf(p).length);
  // Record type not known and steps of several paths match (e.g. "Sketch" is a StageName and a Mid Stage
  // value): the page shows one of them only, so confirm none.
  const unknown = !record || record.recordTypeId === undefined;
  const ambiguous = unknown && new Set(withHits.map((p) => `${p.SobjectType}.${p.SobjectProcessField}`)).size > 1;
  let confirmed = false;
  for (const p of withHits) {
    for (const r of hitsOf(p)) {
      if (ambiguous) {
        r.notes = [`A step of the path "${p.MasterLabel || p.DeveloperName}" (field ${p.SobjectProcessField}), if this record shows that path.`, ...(r.notes || [])];
        continue;
      }
      r.confidence = 'confirmed';
      r.notes = [`This is a step of the path "${p.MasterLabel || p.DeveloperName}" (field ${p.SobjectProcessField}).`, ...(r.notes || [])];
      confirmed = true;
    }
  }
  if (confirmed) demoteSameTextLabels(results, 'path steps show picklist values, not custom labels.');
}

/** Areas that only ever show object, tab or app names: confirm those, demote same-text custom labels. */
function confirmNames(results, keyRe, why) {
  const hits = results.filter((r) => keyRe.test(r.key) && r.confidence === 'exact');
  if (!hits.length) return;
  for (const r of hits) r.confidence = 'confirmed';
  for (const r of results) {
    if (r.source !== SOURCE.CUSTOM_LABEL) continue;
    r.confidence = 'partial';
    r.notes = [`Same words only: ${why}`, ...(r.notes || [])];
  }
}

const STANDARD_AREAS = {
  activityTimeline: { what: 'the activity timeline' },
  duplicates: { what: 'the duplicates card' },
  feed: { what: 'the Chatter feed' },
  reportChart: { what: 'the report chart' },
  path: { what: 'the path (heading and buttons)' },
  calendar: { what: 'the Calendar page (header buttons, views, day headers, My Calendars)' },
  globalHeader: { what: 'the global header (search, reminders, notifications)' },
  pipelineInspection: { what: 'Pipeline Inspection (metric tiles, filters, Metrics menu, tabs and buttons)' },
  forecasts: { what: 'the Forecasts page' },
  inAppGuidance: { what: 'In-App Guidance prompts' },
  fileUpload: { what: 'the file upload area (Upload Files, Or drop files)' },
  utilityBar: { what: 'the To Do List utility' },
};

/**
 * A utility item that shows the name Salesforce gives it (To Do List, History): Salesforce does not translate it
 * (#63, checked live in the dev org with the user's language set to French: both buttons and the open To Do List
 * panel's title stayed in English).
 */
const UTILITY_ENGLISH_NAMES = {
  'runtime_sales_todo_list:unifiedToDoListAuraWrapper': 'To Do List',
  'console:history': 'History',
  'notes:utilityBarNoteList': 'Notes',
};
function utilityNameResult(extra, component, needle) {
  const base = salesforceTextResult('sfdctext:utilityBar', 'confirmed', extra);
  // Only when the page shows the English name: a translated name on screen says otherwise.
  const english = UTILITY_ENGLISH_NAMES[component];
  if (!english || normalize(english) !== needle) return base;
  return { ...base, steps: ['Salesforce gives this utility item its name and does not translate it: it shows in English whatever the user\'s language. Admins cannot translate it.'] };
}

function utilityLabelResult() {
  return {
    key: 'area:utilityItem',
    source: SOURCE.CONTEXT,
    confidence: 'context',
    title: 'Utility bar item label',
    subtitle: 'An item in the utility bar at the bottom of the app',
    steps: [
      'The label is set per app: Setup → App Manager → the app → Edit → Utility Items (Desktop Only) → the item → Label.',
      'Translation Workbench has no Setup Component for utility item labels.',
    ],
    url: '/lightning/setup/NavigationMenus/home',
    notes: [],
  };
}

/**
 * The utility item the text belongs to, from the app utility bars (sfApi loadUtilityBar, current app first).
 * An item whose label is the text wins; else the pointed item (its identifier is among the element's
 * component ids) when it has no label of its own, so the text is the name Salesforce gives the component.
 * Returns { bar, item } or null.
 */
export function findUtilityItem(bars = [], needle = '', componentIds = []) {
  const live = (bars || []).filter(Boolean);
  for (const bar of live) {
    const pointed = bar.items.find((i) => i.label && componentIds.includes(i.id) && normalize(i.label) === needle);
    if (pointed) return { bar, item: pointed };
  }
  for (const bar of live) {
    const item = bar.items.find((i) => i.label && normalize(i.label) === needle);
    if (item) return { bar, item };
  }
  for (const bar of live) {
    const item = bar.items.find((i) => !i.label && componentIds.includes(i.id));
    if (item) return { bar, item };
  }
  return null;
}

/** A utility item label typed in App Manager: Translation Workbench has no Setup Component for it. */
function utilityItemLabelResult({ bar, item }) {
  return {
    key: `utility:${item.id}`,
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'confirmed',
    title: 'Utility item label typed in App Manager',
    subtitle: `Label of the "${item.label}" utility item in the ${bar.app} app`,
    steps: [
      'Translation Workbench and Rename Tabs and Labels have no Setup Component for utility item labels: the typed label shows in every language.',
      `To change it: Setup → App Manager → ${bar.app} → Edit → Utility Items (Desktop Only) → ${item.label} → Label.`,
    ],
    url: SETUP.appManager,
    copy: item.label,
    notes: item.component ? [`Component: ${item.component} (utility bar "${bar.page}").`] : [],
  };
}

// Pipeline Inspection metric tiles (PipelineInspMetricConfig.Metric picklist, read from its describe).
export const PIPELINE_METRICS = {
  TotalPipeline: 'Total',
  ClosedWon: 'Closed Won',
  Commit: 'Commit',
  MostLikely: 'Most Likely',
  BestCase: 'Best Case',
  OpenPipeline: 'Open Pipeline',
  ClosedLost: 'Closed Lost',
};

/** A metric name an admin set in Pipeline Inspection Setup → Define How Metrics Are Grouped: its own Translation Workbench row. */
function pipelineMetricResult(org, m) {
  const wb = workbench(org, { component: 'Pipeline Inspection Metric Configuration', rows: [m.MasterLabel, m.DeveloperName] });
  wb.steps.push(`Find the row: ${m.MasterLabel}`, 'Column: Pipeline Inspection Metric Custom Label');
  const tile = PIPELINE_METRICS[m.Metric] || m.Metric;
  return {
    key: `pipelineMetric:${m.Id}`,
    ...wb,
    confidence: 'confirmed',
    title: `Pipeline Inspection metric name: ${m.MasterLabel}`,
    subtitle: tile ? `The name an admin gave the ${tile} metric (Pipeline Inspection Setup → Define How Metrics Are Grouped)` : 'A metric name an admin set in Pipeline Inspection Setup → Define How Metrics Are Grouped',
    copy: m.MasterLabel,
    notes: [],
  };
}

/**
 * The forecast category tile a lookup was on, from its page marker: button[data-api-name] (targetCapture.js keeps it in
 * hints.attrs), the same in every language and in both rollups (scratch org, Dec 2026): Total_Pipeline, Closed,
 * Commit, Best_Case, Open_Pipeline, Closed_Lost; pipeline change tiles are ChangeMovedIn, ChangeNew…
 * Returns { change: true }, { metric } (a PIPELINE_METRICS key) or null (no marker, or one not known).
 */
export function forecastTile(hints = {}) {
  const api = hints.attrs?.['data-api-name'];
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(api || '')) return null;
  if (/^Change[A-Z]/.test(api)) return { change: true };
  const metric = api === 'Closed' ? 'ClosedWon' : api.replace(/_/g, '');
  return PIPELINE_METRICS[metric] ? { metric } : null;
}

// With single category rollups a tile shows one Forecast Category value (Opportunity.ForecastCategoryName), checked
// live: translating the value in Translation Workbench → Picklist Value changed the tile. The other tiles
// (Total, Closed Won, Closed Lost) show names Salesforce gives them.
const SINGLE_CATEGORY_VALUE = { Commit: 'Commit', BestCase: 'Best Case', OpenPipeline: 'Pipeline' };

/** The Forecast Category value card (Translation Workbench → Picklist Value), or null when the describe has no such value. */
function forecastCategoryResult(org, describes, value) {
  const d = describes.find((x) => x.name === 'Opportunity');
  const f = d?.fields?.find((x) => x.name === 'ForecastCategoryName');
  const pv = f?.picklistValues?.find((v) => v.value === value);
  if (!pv) return null;
  const r = picklistResult(org, d, f, pv, 'confirmed');
  r.notes = [
    'Pipeline Inspection uses single category rollups: this tile shows this Forecast Category value.',
    'The same translation also shows in the Forecast Category field, the Forecasts page columns (single category rollups), list views and reports.',
    ...r.notes,
  ];
  return r;
}

/**
 * A forecast category metric with cumulative rollups that has no name of its own: Translation Workbench lists a
 * metric only after it is renamed (checked live: no rows until then), so the steps say how to create the row.
 */
function unnamedMetricResult(tile) {
  return {
    key: `pipelineMetricUnnamed:${tile}`,
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'confirmed',
    title: `Pipeline Inspection metric: ${tile}`,
    subtitle: `Salesforce's name for the ${tile} metric (cumulative forecast category rollups)`,
    steps: [
      'Translation Workbench lists a metric only after it has a name of its own. This one has none yet.',
      `Give it a name: Setup → Pipeline Inspection Setup → Define How Metrics Are Grouped → Edit → ${tile} → Edit Metric.`,
      'Then translate that name: Setup → Translation Workbench → Translate → Setup Component: Pipeline Inspection Metric Configuration → the new row → column "Pipeline Inspection Metric Custom Label".',
    ],
    url: SETUP.pipelineInspection,
    notes: ['Until then Salesforce shows its own name, in each language Salesforce supports.', 'A new name with no translation shows in every language.'],
  };
}

/**
 * A forecast category metric with cumulative rollups when the metric names were not read (issue #128): whether it
 * has a name of its own is not known, so the card names what was not read and where each case is handled.
 */
function unreadMetricResult(tile) {
  return {
    key: `pipelineMetricUnread:${tile}`,
    source: SOURCE.CONTEXT,
    confidence: 'context',
    title: `Pipeline Inspection metric: ${tile}`,
    subtitle: `The ${tile} metric with cumulative forecast category rollups`,
    steps: [
      'The Pipeline Inspection metric names could not be read.',
      `See the metric's name in Setup → Pipeline Inspection Setup → Define How Metrics Are Grouped → Edit → ${tile}.`,
      'A name an admin gave it is translated in Setup → Translation Workbench → Translate → Setup Component: Pipeline Inspection Metric Configuration (column "Pipeline Inspection Metric Custom Label").',
      'A metric with no name of its own has no row there: give it one first with Edit Metric.',
    ],
    url: SETUP.pipelineInspection,
    notes: [],
  };
}

/**
 * A single category tile that shows a Forecast Category value, when the Opportunity describe does not give that value
 * (issue #128): where it is translated, without the value's label, which was not read.
 */
function unreadForecastCategoryResult(org, tile, value) {
  const { steps } = workbench(org, { component: 'Picklist Value' });
  return {
    key: `pipelineCategoryUnread:${tile}`,
    source: SOURCE.WORKBENCH,
    confidence: 'context',
    title: `Pipeline Inspection metric: ${tile}`,
    subtitle: `The ${tile} metric with single category rollups: a Forecast Category value`,
    steps: [
      "The Opportunity's Forecast Category values could not be read.",
      ...steps,
      `Object: Opportunity, field: Forecast Category, the value with API name "${value}" (the row shows its label, "${value}" unless an admin changed it)`,
    ],
    url: SETUP.workbench,
    notes: [],
  };
}

/** The renamed metric's card (cumulative rollups), with what the name does not change. */
function cumulativeMetricResult(org, m) {
  const r = pipelineMetricResult(org, m);
  r.notes = ['Pipeline Inspection uses cumulative rollups: this tile shows the metric name an admin gave it.', 'Only Pipeline Inspection uses this name: the Forecasts page and the Forecast Category field do not.'];
  return r;
}

/**
 * A forecast category tile, known by its page marker (issue #137). The rollup setting (org.pipelineRollup, sfApi
 * loadPipelineRollup) decides where its name comes from; when it was not read, both places are listed.
 */
function addForecastTileResults(org, tile, describes, results, add) {
  const label = PIPELINE_METRICS[tile.metric];
  demoteLabelsToPartial(results, 'this tile shows a forecast category metric name, not a custom label.');
  // The marker names the tile: other texts with the same words (the Stage value "Closed Won") are coincidences.
  for (const r of results) {
    if (r.confidence !== 'exact') continue;
    r.confidence = 'partial';
    r.notes = ['Same words only: this tile is a Pipeline Inspection forecast category metric.', ...(r.notes || [])];
  }
  const value = SINGLE_CATEGORY_VALUE[tile.metric];
  const single = () => {
    if (value) return forecastCategoryResult(org, describes, value) || unreadForecastCategoryResult(org, label, value);
    return salesforceTextResult(`sfdctext:pipelineMetric.${tile.metric}`, 'confirmed', {
      subtitle: `The ${label} metric with single category rollups`,
      notes: ['With single category rollups admins cannot rename or translate this tile. With cumulative rollups it can be renamed in Setup → Pipeline Inspection Setup.'],
    });
  };
  const row = (org.pipelineMetrics || []).find((m) => m.Metric === tile.metric && m.MasterLabel);
  const unnamed = () => (Array.isArray(org.pipelineMetrics) ? unnamedMetricResult(label) : unreadMetricResult(label));
  const cumulative = () => (row ? cumulativeMetricResult(org, row) : unnamed());
  if (org.pipelineRollup === 'single') return add(single());
  if (org.pipelineRollup === 'cumulative') return add(cumulative());
  // Rollup setting not read (Metadata API refused): both places, each with the rollup it belongs to.
  const where = 'Setup → Pipeline Inspection Setup → Define How Metrics Are Grouped shows the rollup this org uses.';
  for (const [r, rollup] of [[single(), 'single category rollups'], [cumulative(), 'cumulative rollups']]) {
    r.confidence = 'context';
    r.notes = [`This card is for ${rollup}. ${where}`, ...(r.notes || []).filter((n) => !/^Pipeline Inspection uses /.test(n))];
    add(r);
  }
}

/** A Forecasts page column an admin added (Forecasts Settings → Manage Custom Columns): its Workbench row. */
function forecastColumnResult(org, c, matchedLanguage) {
  const wb = workbench(org, { component: 'Forecasting Column Definition', row: c.MasterLabel, rows: [c.MasterLabel, c.DeveloperName] });
  const langs = (c.translations || []).map((t) => t.Language);
  const notes = [langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : 'No translations yet: the column shows this name in every language.'];
  if (matchedLanguage) notes.unshift(matchedLanguage === org.userLanguage ? `You view Salesforce in ${languageName(matchedLanguage)}: the column shows this row's ${languageName(matchedLanguage)} translation.` : `The text is this row's ${languageName(matchedLanguage)} translation.`);
  return {
    key: `forecastColumn:${c.Id}`,
    ...wb,
    confidence: 'confirmed',
    title: `Forecast column name: ${c.MasterLabel}`,
    subtitle: 'A custom column of the Forecasts page (Setup → Forecasts Settings → a forecast type → Manage Custom Columns)',
    copy: c.MasterLabel,
    notes,
  };
}

/**
 * A Forecasts page summary column header (checked live, issue #137): a custom column is its ForecastingColumnDefinition
 * row; with single category rollups the Forecast Category value names the column (Workbench → Picklist Value);
 * cumulative columns (Closed Only, Commit Forecast, Best Case Forecast, Open Pipeline) are Salesforce text.
 */
function addForecastColumnResults(org, needle, results, add) {
  demoteLabelsToPartial(results, 'the Forecasts page names its columns itself, not with custom labels.');
  for (const c of org.forecastColumns || []) {
    if (c.MasterLabel && normalize(c.MasterLabel) === needle) return add(forecastColumnResult(org, c));
    const t = (c.translations || []).find((x) => x.Value && normalize(x.Value) === needle);
    if (t) return add(forecastColumnResult(org, c, t.Language));
  }
  const values = results.filter((r) => r.key.startsWith('picklist:Opportunity.ForecastCategoryName.') && r.confidence === 'exact');
  if (values.length === 1) {
    values[0].confidence = 'confirmed';
    values[0].notes = ['With single category rollups the Forecasts page names each column with its Forecast Category value.', ...(values[0].notes || [])];
    return;
  }
  // Custom columns not read: this header may be one of them.
  const read = Array.isArray(org.forecastColumns);
  add(salesforceTextResult('sfdctext:forecastColumn', read ? 'confirmed' : 'context', {
    subtitle: 'A Forecasts page column Salesforce names (Closed Only, Commit Forecast, Best Case Forecast, Open Pipeline)',
    notes: read ? [] : ['The custom columns were not read. A custom column is translated in Translation Workbench → Forecasting Column Definition.'],
  }));
}

// ---------- Industries Timeline (issue #31) ----------

/**
 * An Industries Timeline setup's name (Setup → Timeline): its Workbench row (Timeline Object Definition, one
 * column: the name). `shown`: the language whose translation is on screen, or null for the name as typed.
 */
function timelineResult(org, t, shown) {
  const wb = workbench(org, { component: 'Timeline Object Definition', row: t.MasterLabel, rows: [t.MasterLabel, t.DeveloperName], pkg: t.NamespacePrefix || null });
  const langs = (t.translations || []).filter((x) => x.Value).map((x) => x.Language);
  const notes = [langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : 'No translations yet.'];
  const mine = org.userLanguage && (t.translations || []).find((x) => x.Language === org.userLanguage && x.Value);
  if (shown) notes.unshift(`The text is this row's ${languageName(shown)} translation.`);
  // Health Cloud org, Dec 2026: the Timeline component showed the name as typed to a French user whose language had
  // a translation (TimelineController.getTimelineMetadata sends masterLabel only).
  else if (mine && normalize(mine.Value) !== normalize(t.MasterLabel)) {
    notes.unshift(`This page shows the name as typed in Setup, not its ${languageName(org.userLanguage)} translation "${mine.Value}": the Timeline component does not use the translation.`);
  }
  if (t.IsActive === false) notes.push('This timeline setup is inactive.');
  return {
    key: `timeline:${t.Id}`,
    ...wb,
    confidence: 'confirmed',
    title: `Timeline name: ${t.MasterLabel}`,
    subtitle: `An Industries Timeline setup${t.BaseObject ? ` on ${t.BaseObject}` : ''} (Setup → Timeline)`,
    copy: t.MasterLabel,
    notes,
  };
}

/** The name at the top of an Industries Timeline, or in its picker: the setup it names. */
function addTimelineResults(org, needle, results, add) {
  demoteLabelsToPartial(results, 'the Timeline shows the name of its setup, not a custom label.');
  const list = org.timelines || [];
  const byName = list.filter((t) => t.MasterLabel && normalize(t.MasterLabel) === needle);
  if (byName.length) {
    for (const t of byName) add(timelineResult(org, t, null));
    return;
  }
  for (const t of list) {
    const tr = (t.translations || []).find((x) => x.Value && normalize(x.Value) === needle);
    if (tr) add(timelineResult(org, t, tr.Language));
  }
  if (results.some((r) => r.key.startsWith('timeline:'))) return;
  // Setups not read (or none has this name): where a timeline's name is set and translated, as context.
  add({
    key: 'timeline:unread',
    ...workbench(org, { component: 'Timeline Object Definition' }),
    confidence: 'context',
    title: 'Timeline name',
    subtitle: 'The name of an Industries Timeline setup (Setup → Timeline)',
    notes: [Array.isArray(org.timelines) ? 'No timeline setup that you can read has this name.' : 'The timeline setups were not read.', 'A setup is renamed in Setup → Timeline and translated in Translation Workbench → Timeline Object Definition.'],
  });
}

// ---------- Identity verification fields (issue #26) ----------

const VERIFY_ROLE = { requiredVerifier: 'a required verifier', optionalVerifier: 'an optional verifier', resultField: 'a search result field' };

/** Where an identity verification field is set: its process and search step. */
function verificationWhere(f) {
  const role = VERIFY_ROLE[f.FieldType] || 'a field';
  return `${role[0].toUpperCase()}${role.slice(1)} in ${f.process ? `the identity verification process "${f.process}"` : 'an identity verification process'}${f.step ? `, search "${f.step}"` : ''}`;
}

/**
 * An identity verification field's label (the verify screen and the search results show it). With a Custom Field
 * Label: its Workbench row (Identity Verification Process Custom Field Label). Without one: the field's name as typed in
 * Setup, which has no Workbench row. `shown`: the language whose translation is on screen, or null.
 */
function verificationResult(org, f, shown) {
  const notes = [];
  if (f.IsActive === false) notes.push('This verification field is inactive.');
  if (!f.CustomFieldLabel) {
    return {
      key: `idv:${f.Id}`,
      source: SOURCE.NOT_TRANSLATABLE,
      confidence: 'confirmed',
      title: `Identity verification field: ${f.MasterLabel}`,
      subtitle: verificationWhere(f),
      copy: f.MasterLabel,
      steps: [
        'This field has no Custom Field Label, so the page shows its name as typed in Setup, and Translation Workbench has no row for it.',
        `Setup → Identity Verification → Identity Verification Process Field → ${f.MasterLabel}: set its Custom Field Label.`,
        'Then translate it in Translation Workbench → Translate → Setup Component: Identity Verification Process Custom Field Label.',
      ],
      url: SETUP.verificationFields,
      notes,
    };
  }
  const langs = (f.translations || []).filter((x) => x.Value).map((x) => x.Language);
  notes.unshift(langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : 'No translations yet.');
  if (shown) notes.unshift(`The text is this row's ${languageName(shown)} translation.`);
  return {
    key: `idv:${f.Id}`,
    ...workbench(org, { component: 'Identity Verification Process Custom Field Label', row: f.CustomFieldLabel, pkg: f.NamespacePrefix || null }),
    confidence: 'confirmed',
    title: `Identity verification field: ${f.CustomFieldLabel}`,
    subtitle: verificationWhere(f),
    copy: f.CustomFieldLabel,
    notes,
  };
}

/**
 * A label on an identity verification screen: the fields of that kind (verifier or search result) that show it. The page shows a field's Custom Field Label
 * in the user's language (checked live in French), else its name as typed. Nothing matched (a heading, a value, a
 * button): false, and the usual search goes on.
 */
function addVerificationResults(org, needle, hints, results, add) {
  // The verify screen lists the verifiers; the search results list the result fields (checked live).
  const onVerifier = (hints.tags || []).includes('industries_common-identity-verifier');
  const list = (org.verificationFields || []).filter((f) => (f.FieldType === 'resultField') !== onVerifier);
  const hits = [];
  for (const f of list) {
    if (f.CustomFieldLabel && normalize(f.CustomFieldLabel) === needle) hits.push([f, null]);
    else if (!f.CustomFieldLabel && f.MasterLabel && normalize(f.MasterLabel) === needle) hits.push([f, null]);
    else {
      const tr = f.CustomFieldLabel && (f.translations || []).find((x) => x.Value && normalize(x.Value) === needle);
      if (tr) hits.push([f, tr.Language]);
    }
  }
  if (!hits.length) return false;
  demoteLabelsToPartial(results, 'an identity verification screen shows the verification field labels, not custom labels.');
  // Active fields first: an inactive one shows on no verification screen.
  hits.sort((a, b) => (a[0].IsActive === false) - (b[0].IsActive === false));
  for (const [f, shown] of hits) add(verificationResult(org, f, shown));
  return true;
}

// ---------- Product specification types (issue #27) ----------

/**
 * True on Setup → Product Specification Type (Lightning Setup, or its classic frame: key prefix 7zi), where the
 * Label column is each type's name (Health Cloud org, Dec 2026).
 */
export function isSpecTypeSetupPage(urls = []) {
  return urls.filter(Boolean).some((u) => {
    try {
      const { host, pathname } = new URL(u);
      if (pathname.startsWith('/lightning/setup/ProductSpecificationType/')) return true;
      return /\.(salesforce-setup|my\.salesforce)\.com$/.test(host) && /^\/7zi(\w{12}(\w{3})?)?(\/|$)/.test(pathname);
    } catch {
      return false;
    }
  });
}

/**
 * A product specification type's name (Product Catalog Management, Setup → Product Specification Type): its
 * Workbench row (Product Specification Type, one column: the name). `shown`: the language whose translation is the
 * text, or null for the name as typed.
 */
function specTypeResult(org, t, shown, confidence, onSetupPage) {
  const wb = workbench(org, { component: 'Product Specification Type', row: t.MasterLabel, rows: [t.MasterLabel, t.DeveloperName], pkg: t.NamespacePrefix || null });
  const langs = (t.translations || []).filter((x) => x.Value).map((x) => x.Language);
  const notes = [langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : 'No translations yet.'];
  const mine = org.userLanguage && (t.translations || []).find((x) => x.Language === org.userLanguage && x.Value);
  if (shown) notes.unshift(`The text is this row's ${languageName(shown)} translation.`);
  // Health Cloud org, Dec 2026: Setup → Product Specification Type showed the name as typed to a French user whose
  // language had a translation.
  else if (onSetupPage && mine && normalize(mine.Value) !== normalize(t.MasterLabel)) {
    notes.unshift(`This Setup page shows the name as typed, not its ${languageName(org.userLanguage)} translation "${mine.Value}".`);
  }
  if (!onSetupPage) notes.unshift('Same words as this product specification type\'s name.');
  return {
    key: `spectype:${t.Id}`,
    ...wb,
    confidence,
    title: `Product specification type: ${t.MasterLabel}`,
    subtitle: `Product Catalog Management (Setup → Product Specification Type, API name ${t.DeveloperName})`,
    copy: t.MasterLabel,
    notes,
  };
}

/**
 * The product specification types whose name, or a translation of it, is the text. On their Setup page the match
 * is confirmed; elsewhere it is the same words (another page may show the type's name, or a record type with the
 * same name: the Health Cloud org names each type's Product record type alike).
 */
function addSpecTypeResults(org, needle, pageUrls, add) {
  const onSetupPage = isSpecTypeSetupPage(pageUrls);
  const confidence = onSetupPage ? 'confirmed' : 'exact';
  const list = (org.specTypes || []).filter((t) => t.MasterLabel);
  const byName = list.filter((t) => normalize(t.MasterLabel) === needle);
  if (byName.length) {
    for (const t of byName) add(specTypeResult(org, t, null, confidence, onSetupPage));
    return;
  }
  for (const t of list) {
    const tr = (t.translations || []).find((x) => x.Value && normalize(x.Value) === needle);
    if (!tr) continue;
    // Another language's translation is a coincidence: a user sees only their own language. The Setup page shows
    // names as typed in every language (checked live in French), so a translation there is one too.
    const coincidence = onSetupPage || (org.userLanguage && tr.Language !== org.userLanguage);
    add(specTypeResult(org, t, tr.Language, coincidence ? 'partial' : confidence, onSetupPage));
  }
}

// ---------- Data Cloud data connectors (issue #24) ----------

/**
 * The texts of each kind: `field` (dataConnectors.js's name), `master` (the Tooling field with the text as typed),
 * `aspect` (Translation Workbench's Aspect, null when it has none), `fileAspect` (the DataConnector file's), `what`.
 * Workbench crashed on the connector's Help Text aspect in the dev org ("field 'SupportMessage' can not be filtered").
 */
export const DATA_CONNECTOR_TEXTS = {
  connector: [
    { field: 'label', master: 'MasterLabel', aspect: 'Field Label', fileAspect: 'Master', what: 'name' },
    { field: 'description', master: 'Description', aspect: 'Description', fileAspect: 'Description', what: 'description' },
    { field: 'help', master: 'SupportMessage', aspect: 'Help Text', fileAspect: 'Help', what: 'support message' },
  ],
  attribute: [
    { field: 'label', master: 'MasterLabel', aspect: 'Field Label', fileAspect: 'Master', what: 'label' },
    { field: 'inputLabel', master: 'Placeholder', aspect: 'Input Label', fileAspect: 'InputLabel', what: 'placeholder' },
    { field: 'infoMessage', master: 'Tooltip', aspect: 'Informational Message', fileAspect: 'InfoMessage', what: 'tooltip' },
    { field: 'errorMessage', master: 'ValidationMessageError', aspect: 'Error Message', fileAspect: 'ErrorMessage', what: 'error message' },
  ],
  option: [{ field: 'label', master: 'MasterLabel', aspect: null, fileAspect: 'Master', what: 'label' }],
  error: [{ field: 'label', master: 'MasterLabel', aspect: null, fileAspect: 'Master', what: 'message' }],
};

/** Translation Workbench's Setup Component of each kind. */
export const DATA_CONNECTOR_COMPONENT = {
  connector: 'Data Connector',
  attribute: 'Data Connector Attribute',
  option: 'Data Connector Attribute Option',
  error: 'Data Connector Error',
};


/**
 * The Translate page steps of one text of a data connector part (dataConnectors.js groupDataConnectors item). An
 * attribute's and an error's Object list is the connector, an option's is the attribute.
 */
export function dataConnectorWorkbench(item, text, master) {
  const parent = item.kind === 'option' ? { id: item.attribute?.Id, label: item.attribute?.MasterLabel } : item.kind === 'connector' ? null : { id: item.connector.Id, label: item.connector.MasterLabel };
  return {
    component: DATA_CONNECTOR_COMPONENT[item.kind],
    ...(parent?.id ? { object: String(parent.id).slice(0, 15), objectLabel: parent.label } : {}),
    aspect: text?.aspect || undefined,
    row: truncate(master, 80),
    rows: [master, item.DeveloperName],
    pkg: item.NamespacePrefix || item.connector?.NamespacePrefix || null,
  };
}

/**
 * The data connector texts that are the text: as typed, or a translation. `setup`: dataConnectors.js
 * groupDataConnectors. Each hit: { item, text (DATA_CONNECTOR_TEXTS entry, or null when a translation matched and the
 * connector's file was not read), language (the translation's, or null for the text as typed), within (the text holds
 * a connector's name as typed: only with `contains`, on the connectors' own page) }.
 */
export function dataConnectorHits(setup, needle, { contains = false } = {}) {
  const hits = [];
  if (!setup || !needle) return hits;
  for (const item of setup.items || []) {
    const texts = DATA_CONNECTOR_TEXTS[item.kind] || [];
    const typed = texts.filter((t) => item.texts?.[t.field] && normalize(item.texts[t.field]) === needle);
    if (typed.length) {
      for (const t of typed) hits.push({ item, text: t, language: null });
      continue;
    }
    // A connector's name inside a longer text ("New SFTL Widget Feed Source", the title of its connection form).
    // On a French page the title holds the French name ("Nouvelle source Flux de widgets SFTL").
    if (contains && item.kind === 'connector') {
      // Before the connector's file is read, its LocalizedValue rows stand in (which text each is, is not known yet).
      const translated = item.tr ? Object.entries(item.tr.label || {}) : (item.local || []).map((l) => [l.Language, l.Value]);
      const names = [[null, item.texts?.label], ...translated].map(([lang, n]) => [lang, normalize(n)]);
      const held = names.find(([, n]) => n && n.length >= 4 && needle !== n && wordContains(needle, n));
      if (held) {
        hits.push({ item, text: held[0] && !item.tr ? null : texts[0], language: held[0], within: true });
        continue;
      }
    }
    if (item.tr) {
      for (const t of texts) for (const [lang, v] of Object.entries(item.tr[t.field] || {})) if (normalize(v) === needle) hits.push({ item, text: t, language: lang });
    } else {
      const langs = new Set();
      for (const l of item.local || []) if (normalize(l.Value) === needle && !langs.has(l.Language)) langs.add(l.Language) && hits.push({ item, text: null, language: l.Language });
    }
  }
  return hits;
}

/**
 * Whether a card needs the connectors' files (background.js): a hit on an own connector's part with translations
 * whose file is not read, to name which text a translation is and which languages translate a text.
 */
export function dataConnectorNeedsFiles(hits) {
  return (hits || []).some((h) => !h.item.tr && !h.item.connector?.NamespacePrefix && (h.item.local || []).length);
}

const DATA_CONNECTOR_THING = { connector: 'data connector', attribute: 'data connector attribute', option: 'data connector attribute option', error: 'data connector error' };

function dataConnectorResult(org, { item, text: t, language, within }, confidence) {
  const thing = DATA_CONNECTOR_THING[item.kind];
  const master = t ? item.texts[t.field] : item.texts.label;
  const wb = workbench(org, dataConnectorWorkbench(item, t, master || item.DeveloperName));
  const notes = [];
  if (!t) {
    const aspects = DATA_CONNECTOR_TEXTS[item.kind].map((x) => x.aspect).filter(Boolean);
    notes.push(`The text is this ${thing}'s ${languageName(language)} translation${aspects.length > 1 ? `: pick the aspect that shows it (${aspects.join(', ')})` : ''}.`);
  } else {
    if (within) notes.push(`The text holds this ${thing}'s ${t.what}, "${language ? item.tr.label[language] : item.texts.label}"${language ? ` (${languageName(language)} translation)` : ''}. Salesforce writes the words around it.`);
    else if (confidence === 'confirmed') notes.push(language ? `The text is this ${thing}'s ${t.what}, ${languageName(language)} translation.` : `The text is this ${thing}'s ${t.what}.`);
    else notes.push(language ? `Same words as this ${thing}'s ${t.what}, ${languageName(language)} translation.` : `Same words as this ${thing}'s ${t.what}.`);
    if (item.tr) {
      const langs = Object.keys(item.tr[t.field] || {}).sort();
      notes.push(langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : 'No translations yet.');
    } else if (!(item.local || []).length) notes.push('No translations yet.');
    if (t.field === 'help' && item.kind === 'connector')
      notes.push('Translation Workbench shows an error for the Help Text aspect of data connectors (Salesforce, Dec 2026). Translate the support message in the connector\'s metadata file instead: a translation with aspect "Help".');
  }
  if (item.kind === 'option') notes.push(`Option of the attribute "${item.attribute?.MasterLabel}".`);
  if (item.kind !== 'connector') notes.push(`Connector: ${item.connector.MasterLabel}.`);
  const kindTitle = { connector: 'Data connector', attribute: 'Data connector attribute', option: 'Data connector option', error: 'Data connector error' }[item.kind];
  return {
    key: `dconn:${item.kind}:${item.Id}:${t?.field || 'any'}${within ? ':within' : ''}`,
    ...wb,
    confidence,
    title: `${kindTitle}: ${truncate(item.texts.label || item.DeveloperName, 80)}`,
    subtitle: `Data Cloud (data connector ${item.connector.MasterLabel}, API name ${item.DeveloperName})`,
    copy: master || item.DeveloperName,
    copyLabel: 'text',
    notes,
  };
}

/**
 * Whether the page is Data Cloud's connector setup (Setup → Data Cloud → Other Connectors): its "New" picker shows each
 * connector's name and description, and its connection form the connector's name in the title ("New SFTL Widget Feed
 * Source") and its attributes' and options' labels (checked live in a Trailhead playground with Data Cloud, Dec 2026).
 */
export function isConnectorSetupPage(urls = []) {
  return (urls || []).some((u) => {
    try {
      return /^\/lightning\/setup\/ConnectorsFrameworkSetup\//.test(new URL(u).pathname);
    } catch {
      return false;
    }
  });
}

function addDataConnectorResults(org, needle, pageUrls, add) {
  const page = isConnectorSetupPage(pageUrls);
  for (const h of dataConnectorHits(org.dataConnectors, needle, { contains: page })) {
    // On the connector setup page the text is the connector's own: as typed, or in the user's language (the page shows
    // translations, checked live in French); elsewhere it is the same words. A translation in another language than
    // the user's is a coincidence.
    let confidence = page && !h.within && (!h.language || (h.text && h.language === org.userLanguage)) ? 'confirmed' : 'exact';
    if (h.within || (h.language && h.language !== org.userLanguage)) confidence = 'partial';
    add(dataConnectorResult(org, h, confidence));
  }
}

// ---------- Record alert categories and templates (issue #28) ----------

// The texts of a category and a template (recordAlerts.js RECORD_ALERT_FIELDS, kept here so locator.js reads no org).
const RECORD_ALERT_TEXTS = {
  category: [
    { field: 'label', master: 'MasterLabel', aspect: 'Field Label', what: 'label' },
    { field: 'description', master: 'Description', aspect: 'Description', what: 'description' },
  ],
  template: [
    { field: 'label', master: 'MasterLabel', aspect: 'Field Label', what: 'label' },
    { field: 'subject', master: 'Subject', aspect: 'Body', what: 'subject' },
    { field: 'description', master: 'Description', aspect: 'Description', what: 'description' },
  ],
};

/**
 * The record alert page the text is on: 'category' (Setup → Record Alert Category, or its classic frame: key prefix
 * 0qX), 'template' (Setup → Record Alert Template, a template's record page, key prefix 2qZ) or 'alert' (a record
 * alert's own page, key prefix 0qZ), else null. Health Cloud org, Dec 2026.
 */
export function recordAlertPage(urls = []) {
  for (const u of urls.filter(Boolean)) {
    try {
      const { host, pathname } = new URL(u);
      if (/^\/lightning\/setup\/RecordAlertCategory\//.test(pathname)) return 'category';
      if (/^\/lightning\/(setup\/RecordAlertTemplate|r\/RecordAlertTemplate)\//.test(pathname)) return 'template';
      if (/^\/lightning\/r\/RecordAlert\//.test(pathname)) return 'alert';
      if (/\.(salesforce-setup|my\.salesforce)\.com$/.test(host)) {
        if (/^\/0qX(\w{12}(\w{3})?)?(\/|$)/.test(pathname)) return 'category';
        if (/^\/2qZ(\w{12}(\w{3})?)?(\/|$)/.test(pathname)) return 'template';
      }
    } catch {
      // not an address
    }
  }
  return null;
}

/**
 * One text of a record alert category or template: its Workbench row (Record Alert Category or Record Alert Template,
 * the aspect of that text). `hit`: { kind, item, text (RECORD_ALERT_TEXTS entry, or null when a translation matched
 * and its aspect was not read), language (the translation shown, or null for the text as typed) }.
 */
function recordAlertResult(org, { kind, item, text: t, language }, confidence, page, categoryOf) {
  const component = kind === 'category' ? 'Record Alert Category' : 'Record Alert Template';
  const master = t ? item[t.master] : null;
  const row = master || item.MasterLabel;
  const wb = workbench(org, { component, aspect: t?.aspect, row: truncate(row, 80), rows: [row, item.DeveloperName], pkg: item.NamespacePrefix || null });
  const notes = [];
  const thing = kind === 'category' ? 'record alert category' : 'record alert template';
  if (!t) notes.push(`The text is this ${thing}'s ${languageName(language)} translation of its ${kind === 'category' ? 'label or description' : 'label, subject or description'}: pick the aspect that shows it (${RECORD_ALERT_TEXTS[kind].map((x) => x.aspect).join(', ')}).`);
  else {
    const where = language ? `this row's ${languageName(language)} translation` : `this ${thing}'s ${t.what}`;
    notes.push(page && confidence === 'confirmed' ? `The text is ${where}.` : `Same words as ${language ? `${where} (the ${thing}'s ${t.what})` : where}.`);
    if (t.aspect === 'Body') notes.push('Translation Workbench calls the subject "Body".');
    // Which languages translate this text is known only when every language with a Localization row was read.
    const known = Object.entries(item.fields || {});
    const allRead = (item.local || []).every((l) => item.fields?.[l.Language]);
    if (!(item.local || []).length) notes.push('No translations yet.');
    else if (allRead) {
      const langs = known.filter(([, f]) => f?.[t.field]).map(([l]) => l);
      notes.push(langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : 'No translations yet.');
    }
    // Health Cloud org, Dec 2026, a French user: a record alert's page and a template's page showed the category name
    // and the template's texts as typed, not their French translations.
    const mine = org.userLanguage && item.fields?.[org.userLanguage]?.[t.field];
    if (page && !language && mine && normalize(mine) !== normalize(master)) notes.push(`This page shows the ${t.what} as typed, not its ${languageName(org.userLanguage)} translation "${mine}".`);
  }
  if (kind === 'template' && categoryOf) notes.push(`Category: ${categoryOf}.`);
  return {
    key: `ralert:${kind}:${item.Id}:${t?.field || 'any'}`,
    ...wb,
    confidence,
    title: `Record alert ${kind}: ${item.MasterLabel}`,
    subtitle: `Record Alerts (Setup → Record Alert ${kind === 'category' ? 'Category' : 'Template'}, API name ${item.DeveloperName})`,
    copy: master || item.MasterLabel,
    copyLabel: 'text',
    notes,
  };
}

/**
 * The record alert category and template texts that are the text: as typed, or a translation. On their own pages the
 * text as typed is confirmed (a category's name on a record alert's page, a template's texts on its page); elsewhere it
 * is the same words (a record alert's subject is the alert's own text, which can repeat a template's). A translation
 * is a coincidence on those pages, which show texts as typed in every language (checked live in French), and in
 * another language than the user's.
 */
export function recordAlertHits(setup, needle) {
  const hits = [];
  if (!setup || !needle) return hits;
  for (const kind of ['category', 'template']) {
    for (const item of setup[kind === 'category' ? 'categories' : 'templates'] || []) {
      const texts = RECORD_ALERT_TEXTS[kind];
      const typed = texts.filter((t) => item[t.master] && normalize(item[t.master]) === needle);
      if (typed.length) {
        for (const t of typed) hits.push({ kind, item, text: t, language: null });
        continue;
      }
      const shown = [];
      for (const [lang, f] of Object.entries(item.fields || {})) for (const t of texts) if (f?.[t.field] && normalize(f[t.field]) === needle) shown.push({ kind, item, text: t, language: lang });
      // A translation whose aspect was not read: its Localization row says only the language.
      const read = new Set(Object.keys(item.fields || {}));
      for (const l of item.local || []) if (!read.has(l.Language) && normalize(l.Value) === needle && !shown.some((s) => s.language === l.Language)) shown.push({ kind, item, text: null, language: l.Language });
      hits.push(...shown);
    }
  }
  return hits;
}

/**
 * The languages whose Translations file a card needs and that are not read yet (background.js): a translation's
 * language, to know which text it is, and the user's language, to say what a page that shows texts as typed leaves
 * out. Only an own item's (package items are not retrieved), and only a language it has a Localization row in.
 */
export function recordAlertLanguagesToRead(hits, userLanguage) {
  const langs = new Set();
  for (const h of hits || []) {
    if (h.item.NamespacePrefix) continue;
    const read = new Set(Object.keys(h.item.fields || {}));
    for (const l of [h.language, userLanguage]) if (l && !read.has(l) && (h.item.local || []).some((x) => x.Language === l)) langs.add(l);
  }
  return [...langs].sort();
}

function addRecordAlertResults(org, needle, pageUrls, add) {
  const page = recordAlertPage(pageUrls);
  const categoryName = new Map((org.recordAlerts.categories || []).map((c) => [c.Id, c.MasterLabel]));
  for (const h of recordAlertHits(org.recordAlerts, needle)) {
    // A category's name shows on a record alert's page and a template's page too (its Record Alert Category field).
    const own = page === h.kind || (h.kind === 'category' && h.text?.field === 'label' && (page === 'alert' || page === 'template'));
    let confidence = own ? 'confirmed' : 'exact';
    if (h.language && (page || (org.userLanguage && h.language !== org.userLanguage))) confidence = 'partial';
    add(recordAlertResult(org, h, confidence, page, h.kind === 'template' ? categoryName.get(h.item.RecordAlertCategoryId) : null));
  }
}

// ---------- Decision Explainer message templates (issue #25) ----------

// A token in a message: {Age}. Each must be an Expression Set Message Token (Setup → Expression Set Message Token):
// saving a message with an unknown one fails (Health Cloud org, Dec 2026). An expression set's result fills it in.
const EXPLANATION_TOKEN = /\{!?[A-Za-z][A-Za-z0-9_]*\}/g;

const RESULT_WORDS = { Passed: 'passed', Failed: 'failed', NoResult: 'no result' };

/**
 * How a message template gives the text: 'typed' (the message as typed, tokens and all: the Setup list and the
 * Workbench grid show it so), 'filled' (an explanation whose tokens hold values) or null. A message whose words
 * outside its tokens are fewer than 8 letters is matched as typed only: "{Reason}" alone would match any text.
 */
export function explanationMatch(message, text) {
  // Not normalize(): it drops a trailing "(18)" as a record count, and a message can end in "({MinimumAge})".
  const norm = (s) => String(s ?? '').normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const m = norm(message);
  const t = norm(text);
  if (!m || !t) return null;
  if (m === t) return 'typed';
  const parts = m.split(EXPLANATION_TOKEN);
  if (parts.length < 2 || parts.join('').replace(/[\s\p{P}]/gu, '').length < 8) return null;
  const re = new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+?')}$`, 's');
  return re.test(t) ? 'filled' : null;
}

/** Calculation, DecisionTableLookup… → "calculation", "decision table lookup". */
const stepWords = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

/** A message template's card: its Translation Workbench row (Explainability Message Template, row = the message). */
function explanationResult(org, t, { language, how }, confidence) {
  const tokens = [...new Set(String(t.Message || '').match(EXPLANATION_TOKEN) || [])];
  const notes = [];
  if (language) notes.push(`The text is this row's ${languageName(language)} translation.`);
  if (how === 'filled') notes.push(`The page shows ${shortList(tokens)} filled in. The row shows the message with its tokens.`);
  if (tokens.length) notes.push(`Keep ${shortList(tokens)} as typed in each translation: they are filled in when the message shows.`);
  const langs = (t.translations || []).filter((x) => x.Value).map((x) => x.Language);
  notes.push(langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : 'No translations yet.');
  if (t.IsDefault) notes.push('This is the default message for its step type and result.');
  notes.push(`Setup → Explainability Message Template → ${t.MasterLabel || t.DeveloperName} changes the message itself.`);
  const result = RESULT_WORDS[t.ResultType] || stepWords(t.ResultType);
  const step = stepWords(t.ExpressionSetStepType);
  return {
    key: `emt:${t.Id}`,
    ...workbench(org, { component: 'Explainability Message Template', row: truncate(t.Message, 100), rows: [t.Message], pkg: t.NamespacePrefix || null }),
    confidence,
    title: `Explanation message: ${t.MasterLabel || t.DeveloperName}`,
    subtitle: `A Decision Explainer message template${step ? ` for a ${step} step` : ''}${result ? `, result ${result}` : ''}`,
    copy: t.Message,
    copyLabel: 'text',
    notes,
  };
}

/**
 * Decision Explainer message templates whose message, or a translation of it, is the text: as typed (Setup →
 * Explainability Message Template, the Workbench grid) or with its tokens filled in (an explanation). A translation
 * in another language than the user's is a coincidence: a similar text. Returns whether a match other than such a
 * coincidence was found.
 */
function addExplanationResults(org, text, results, add) {
  const hits = [];
  const coincidence = ({ language }) => !!(language && org.userLanguage && language !== org.userLanguage);
  for (const t of org.explanationTemplates || []) {
    const how = explanationMatch(t.Message, text);
    if (how) {
      hits.push([t, { language: null, how }]);
      continue;
    }
    // The user's language first: another language can hold the same words.
    const translations = [...(t.translations || [])].sort((a, b) => (b.Language === org.userLanguage) - (a.Language === org.userLanguage));
    for (const tr of translations) {
      const trHow = tr.Value && explanationMatch(tr.Value, text);
      if (trHow) {
        hits.push([t, { language: tr.Language, how: trHow }]);
        break;
      }
    }
  }
  if (!hits.length) return false;
  const own = hits.filter(([, m]) => !coincidence(m));
  if (own.length) demoteLabelsToPartial(results, 'explanation messages come from Decision Explainer message templates, not custom labels.');
  // The message as typed first: a filled-in match of another template is the less sure one.
  own.sort((a, b) => (a[1].how === 'filled') - (b[1].how === 'filled'));
  for (const [t, m] of own) add(explanationResult(org, t, m, own.length === 1 || (m.how === 'typed' && own[1]?.[1].how === 'filled') ? 'confirmed' : 'exact'));
  for (const [t, m] of hits) if (coincidence(m)) add(explanationResult(org, t, m, 'partial'));
  return own.length > 0;
}

// ---------- In-App Guidance (issue #139) ----------

// The parts of a prompt targetCapture.js tells apart (hints.promptPart), the PromptVersion field each shows and its
// Aspect on Translation Workbench → Prompt Version (dev org, Dec 2026). With an Aspect chosen, a row shows that
// text itself (the title, the body…), and the row's Id is the PromptVersion Id.
// `tag`: the text's tag in the Translations file, which the panel's Edit saves (issue #15).
const PROMPT_PARTS = {
  title: { field: 'Title', aspect: 'Title', what: 'title', tag: 'title' },
  body: { field: 'Body', aspect: 'Body', what: 'body', tag: 'body' },
  action: { field: 'ActionButtonLabel', aspect: 'Action Button Label', what: 'action button', tag: 'actionButtonLabel' },
  dismiss: { field: 'DismissButtonLabel', aspect: 'Dismiss Button Label', what: 'dismiss button', tag: 'dismissButtonLabel' },
  header: { field: 'Header', aspect: 'Header', what: 'header', tag: 'header' },
};

/** A prompt text as the page shows it: the body is rich text. */
const promptNorm = (s) => normalize(htmlToText(s));

/** The version shows this text as its title, in the master language or a translation. */
function versionHasTitle(v, n) {
  return !!n && [v.Title, ...(v.translations || []).map((t) => t.Value)].some((x) => x && promptNorm(x) === n);
}

const isWalkthrough = (p, v) => v.StepNumber != null;

/**
 * The org's prompt texts equal to the text: [{ p, v, part, language }]. A master text is matched in the part
 * pointed at (every part when not known); a translation names no field (PromptVersionLocalization has none),
 * so its part is the one pointed at, or null.
 */
function findPromptTexts(org, needle, part) {
  const parts = PROMPT_PARTS[part] ? [part] : Object.keys(PROMPT_PARTS);
  const hits = [];
  for (const p of org.prompts || []) {
    for (const v of p.versions || []) {
      const own = parts.filter((k) => v[PROMPT_PARTS[k].field] && promptNorm(v[PROMPT_PARTS[k].field]) === needle);
      for (const k of own) hits.push({ p, v, part: k, language: null });
      if (own.length) continue;
      const t = (v.translations || []).find((x) => x.Value && promptNorm(x.Value) === needle);
      if (t) hits.push({ p, v, part: PROMPT_PARTS[part] ? part : null, language: t.Language });
    }
  }
  return hits;
}

/** The card of one text of an org's prompt: its Translation Workbench → Prompt Version row. */
function promptResult(org, { p, v, part, language }, confidence) {
  const info = PROMPT_PARTS[part] || null;
  const master = info ? v[info.field] : null;
  const shown = master ? htmlToText(master) : '';
  const name = p.MasterLabel || p.DeveloperName;
  const walk = isWalkthrough(p, v);
  const wb = workbench(org, { component: 'Prompt Version', aspect: info?.aspect, row: shown ? truncate(shown, 80) : null, rows: shown ? [shown, master] : [], pkg: p.NamespacePrefix || null });
  if (!info) wb.steps.push('Aspect: the text you pointed at (Title, Body, Action Button Label, Dismiss Button Label or Header)');
  // Rows are named by their text, which can repeat ("Got it" in many prompts): Go to translation finds the row by Id.
  if (info) wb.goto.rowId = v.Id;
  if (part === 'body') Object.assign(wb.goto, { rowMatch: 'richText', rowLabel: truncate(shown, 80) });
  const notes = [];
  const lang = languageName(language);
  if (language) notes.push(language === org.userLanguage ? `You view Salesforce in ${lang}: the prompt shows this row's ${lang} translation.` : `The text is this row's ${lang} translation.`);
  if (walk && v.StepNumber != null) notes.push(`Step ${v.StepNumber} of the walkthrough. Each step is its own row.`);
  const langs = [...new Set((v.translations || []).map((t) => t.Language))];
  notes.push(langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : `No translations yet: the ${walk ? 'step' : 'prompt'} shows this text in every language.`);
  notes.push(`Setup → In-App Guidance → ${name} changes the text itself.`);
  return {
    key: `prompt:${v.Id}.${part || 'text'}`,
    ...wb,
    confidence,
    title: walk ? `Walkthrough ${name}${v.StepNumber != null ? `, step ${v.StepNumber}` : ''}` : `In-App Guidance prompt ${name}`,
    subtitle: info ? `The ${info.what} of this ${walk ? 'walkthrough step' : 'prompt'}` : `A text of this ${walk ? 'walkthrough step' : 'prompt'}`,
    copy: shown || name,
    // Prompt text is not an API name: a long one's button says "Copy text".
    copyLabel: 'text',
    notes,
    // What the panel's Edit saves (issue #15, workbenchEdit.js workbenchTarget): the text's entry in the Translations
    // file, named by the prompt's API name, the version's name (its MasterLabel) and a walkthrough step's number.
    // Only a known part of the org's own prompt; a package prompt keeps Go to translation.
    ...(info && !p.NamespacePrefix ? { prompt: { name: p.DeveloperName, version: v.MasterLabel || p.MasterLabel || null, step: v.StepNumber ?? null, tag: info.tag } } : {}),
  };
}

/** The prompts were not read: where an org's prompt is translated, as context. */
function promptContextResult(org, part) {
  const info = PROMPT_PARTS[part] || null;
  const wb = workbench(org, { component: 'Prompt Version', aspect: info?.aspect });
  return {
    key: 'area:inAppGuidance',
    ...wb,
    confidence: 'context',
    title: 'In-App Guidance prompt',
    subtitle: "Your org's prompts and walkthroughs are translated in Translation Workbench → Prompt Version",
    notes: ["The org's prompts were not read. Salesforce translates the prompts it ships; they are not listed there."],
  };
}

/**
 * A text inside an In-App Guidance prompt or walkthrough (issue #139). The org's own prompts (sfApi loadPrompts)
 * are its Prompt Version rows; a text no org prompt has is Salesforce's: a prompt Salesforce ships (not returned
 * by the API, not in Translation Workbench), a walkthrough's Next / Back / Done or its step count.
 */
function addPromptResults(org, needle, hints, results, add) {
  demoteLabelsToPartial(results, 'prompt text is typed in Setup → In-App Guidance, not a custom label.');
  // Field labels, object names… with the same words are coincidences: the marker says this is a prompt.
  const sameWordsOnly = () => {
    for (const r of results) {
      if (r.confidence !== 'exact' && r.confidence !== 'confirmed') continue;
      r.confidence = 'partial';
      r.notes = ['Same words only: this is In-App Guidance prompt text.', ...(r.notes || [])];
    }
  };
  const part = hints.promptPart || null;
  if (part === 'steps') {
    sameWordsOnly();
    add(salesforceTextResult('sfdctext:inAppGuidance', 'confirmed', { subtitle: 'The step count of a walkthrough ("Step 1 of 2")' }));
    return;
  }
  if (!needle) return;
  if (!Array.isArray(org.prompts)) {
    add(promptContextResult(org, part));
    return;
  }
  let hits = findPromptTexts(org, needle, part);
  // The same text in several prompts ("Got it"): the prompt's own title says which one is showing.
  const title = promptNorm(hints.promptTitle || '');
  if (hits.length > 1 && title) {
    const own = hits.filter((h) => versionHasTitle(h.v, title));
    if (own.length) hits = own;
  }
  sameWordsOnly();
  if (hits.length) {
    for (const h of hits) add(promptResult(org, h, hits.length === 1 ? 'confirmed' : 'exact'));
    return;
  }
  // No org prompt has this text. Its title still shows whether the prompt is the org's.
  const orgPrompt = title ? org.prompts.find((p) => (p.versions || []).some((v) => versionHasTitle(v, title))) : null;
  // A title, body or header of the org's prompt is the admin's text, even when it is not read as typed (rich text
  // with a list or link, an edit made after the prompts were read): that part's row of the step showing.
  if (orgPrompt && ['title', 'body', 'header'].includes(part)) {
    const v = orgPrompt.versions.find((x) => versionHasTitle(x, title));
    add(promptResult(org, { p: orgPrompt, v, part, language: null }, 'exact'));
    return;
  }
  if (orgPrompt) {
    add(salesforceTextResult('sfdctext:inAppGuidance', 'confirmed', {
      subtitle: `Text Salesforce adds to your org's prompt ${orgPrompt.MasterLabel || orgPrompt.DeveloperName} (walkthrough buttons Next, Back, Done)`,
    }));
    return;
  }
  add(salesforceTextResult('sfdctext:inAppGuidance', 'confirmed', {
    subtitle: 'A prompt Salesforce ships (In-App Guidance)',
    notes: ['Salesforce translates the prompts it ships. Translation Workbench does not list them.'],
  }));
}

// ---------- chatbots and messaging (issue #140) ----------
// targetCapture.js (chatHints) names the page and the part: the Einstein Bot Builder (a dialog name, a message, the
// builder's own text), a messaging component's page, or the agent's conversation. background.js reads the bot
// (chatApi loadBot) into org.bot and the messaging components (loadMessagingComponents) into org.messagingComponents.
// Bot text is translated in the bot builder itself; Translation Workbench has no bot component (scratch org with
// Chatbot + LiveMessage, Dec 2026). Messaging components are translated in Translation Workbench.

const chatNorm = (s) => normalize(htmlToText(s));
const CHAT_WHY = 'chat text is typed in the bot builder or on a messaging component, not taken from a custom label.';

/**
 * What is open in the Einstein Bot Builder, from its address: a bot (…#/bot/…?botId=0Xx…&versionId=0X9…), a bot
 * template (…#/template/…?templateId=1qo…) or a bot block (…#/block/…?versionId=0xR…&blockId=0w0…), issue #145.
 * Returns { kind: 'bot' | 'template' | 'block', botId, templateId, blockId, versionId, dialogId }, or null.
 */
export function botIdsOf(urls = []) {
  for (const u of urls) {
    if (!/\/chatbots\/botBuilder\.app/.test(u || '')) continue;
    const hash = String(u).split('#')[1] || '';
    const q = new URLSearchParams(hash.split('?')[1] || '');
    const ok = (v) => (/^[a-zA-Z0-9]{15,18}$/.test(v || '') ? v : null);
    const ids = { botId: null, templateId: null, blockId: null, versionId: ok(q.get('versionId')), dialogId: ok(q.get('dialogId')) };
    if (ok(q.get('botId'))) return { kind: 'bot', ...ids, botId: ok(q.get('botId')) };
    if (/^\/template\//.test(hash) && ok(q.get('templateId'))) return { kind: 'template', ...ids, versionId: null, templateId: ok(q.get('templateId')) };
    if (/^\/block\//.test(hash) && ok(q.get('blockId'))) return { kind: 'block', ...ids, blockId: ok(q.get('blockId')) };
  }
  return null;
}

/** The bot builder page that shows a dialog's translations (its Dialog Translations tab), for a bot, template or block. */
export function botTranslationsPath({ kind = 'bot', botId, templateId, blockId, versionId, dialogId }) {
  const tab = dialogId ? 'translations' : 'detail';
  const d = dialogId ? `dialogId=${dialogId}&` : '';
  if (kind === 'template') return `/chatbots/botBuilder.app#/template/dialogs/${tab}?${d}templateId=${templateId}`;
  if (kind === 'block') return `/chatbots/botBuilder.app#/block/dialogs/${tab}?versionId=${versionId}&${d}blockId=${blockId}`;
  const q = `botId=${botId}&versionId=${versionId}${dialogId ? `&dialogId=${dialogId}` : ''}`;
  return `/chatbots/botBuilder.app#/bot/dialogs/${tab}?${q}`;
}

/** How a card names what is open: "Bot", "Bot template", "Bot block". */
const BOT_KIND = { bot: { name: 'Bot', lower: 'bot', tab: 'My Bots' }, template: { name: 'Bot template', lower: 'bot template', tab: 'Bot Templates' }, block: { name: 'Bot block', lower: 'bot block', tab: 'Bot Blocks' } };

/** The Ids of a bot, template or block that its builder address carries, for botTranslationsPath. */
function botWhere(bot, dialogId) {
  const kind = bot.kind || 'bot';
  if (kind === 'template') return { kind, templateId: bot.id, dialogId };
  if (kind === 'block') return { kind, blockId: bot.id, versionId: bot.versionId, dialogId };
  return { kind, botId: bot.id, versionId: bot.versionId, dialogId };
}

/**
 * The bot's texts equal to the text: [{ d, part: 'name' | 'message', index, message, language }]. A text the bot
 * shows in another language (the builder's French view, a French conversation) is matched through its translation.
 * `part`: the part pointed at, when known. `dialogId`: the dialog open in the builder: its own texts first.
 */
function findBotTexts(bot, needle, part, dialogId) {
  const hits = [];
  for (const d of bot?.dialogs || []) {
    const langs = Object.entries(d.translations || {});
    if (part !== 'message') {
      if (chatNorm(d.label) === needle) hits.push({ d, part: 'name', index: 0, language: null });
      else {
        const t = langs.find(([, x]) => x.label && chatNorm(x.label) === needle);
        if (t) hits.push({ d, part: 'name', index: 0, language: t[0] });
      }
    }
    if (part === 'name') continue;
    d.messages.forEach((m, i) => {
      if (chatNorm(m.text) === needle) return hits.push({ d, part: 'message', index: i + 1, message: m, language: null });
      const t = langs.find(([, x]) => x.messages?.[m.id] && chatNorm(x.messages[m.id]) === needle);
      if (t) hits.push({ d, part: 'message', index: i + 1, message: m, language: t[0] });
    });
  }
  const own = dialogId ? hits.filter((h) => h.d.id && h.d.id.slice(0, 15) === dialogId.slice(0, 15)) : [];
  return own.length ? own : hits;
}

/**
 * "Go to translation" of one text of a bot, template or block (a dialog's name, or its message number `index`, from
 * 1): its row on the dialog's Dialog Translations tab. Null when the dialog's Id is unknown. The side panel's cards
 * and the report's rows (report.js botItems, issue #10) use it.
 */
export function botTextGoto(bot, d, part, message, index) {
  if (!d.id) return null;
  return {
    page: 'botTranslations',
    ...botWhere(bot, d.id),
    // d.rows (issue #2): a question's retries and choices are rows too. Older cached data has none.
    rowIndex: part === 'message' && d.rows?.includes(message.id) ? 1 + d.rows.indexOf(message.id) : index,
    rowCount: 1 + (d.rows?.length || d.messages.length),
    rowType: part === 'name' ? 'Dialog' : 'Message',
    text: part === 'name' ? d.label : htmlToText(message.text),
    translations: Object.fromEntries(Object.entries(d.translations || {}).map(([l, t]) => [l, part === 'name' ? t.label : t.messages?.[message.id]]).filter(([, v]) => v)),
  };
}

/** The card of one text of a bot: its row on the dialog's Dialog Translations tab in the bot builder. */
function botTextResult(org, bot, { d, part, index, message, language }, confidence) {
  const shown = part === 'name' ? d.label : htmlToText(message.text);
  const row = part === 'name' ? 'Dialog | Dialog Name' : 'Message | Bot Says';
  const langs = Object.entries(d.translations || {})
    .filter(([, t]) => (part === 'name' ? t.label : t.messages?.[message.id]))
    .map(([l]) => l);
  const notes = [];
  const lang = languageName(language);
  if (language) notes.push(language === org.userLanguage ? `You view Salesforce in ${lang}: the bot shows this row's ${lang} translation.` : `The text is this row's ${lang} translation.`);
  if (part === 'name') notes.push('The bot shows a dialog name as a menu option or button.');
  notes.push(langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : bot.kind ? 'No translations yet: this text is the same in every language.' : 'No translations yet: the bot shows this text in every language.');
  const kind = BOT_KIND[bot.kind || 'bot'];
  if (bot.kind) {
    notes.push(`The language list and the Dialog Translations tab show once the ${kind.lower} has a second language (bot builder → Overview → Conversation Languages)${bot.languages.length ? `: ${['the primary language', ...bot.languages.map(languageName)].join(', ')}` : ''}.`);
  } else {
    notes.push(`The language list holds the languages of the bot (bot builder → Overview → Languages)${bot.languages.length ? `: ${['the primary language', ...bot.languages.map(languageName)].join(', ')}` : ''}.`);
  }
  const where = botWhere(bot, d.id);
  // The tab's own row number (issue #2): a question's prompt, retries and choices are rows too. Older cached data
  // has no d.rows: its message number then.
  const tabRow = part === 'message' && d.rows?.length > 1 && d.rows.includes(message.id) ? 2 + d.rows.indexOf(message.id) : null;
  return {
    key: `${bot.kind || 'bot'}:${bot.name}.${d.name}.${part === 'name' ? 'name' : message.id || index}`,
    source: SOURCE.BOT_BUILDER,
    confidence,
    title: `${kind.name} ${bot.label}: dialog ${d.label}`,
    subtitle: part === 'name' ? 'The name of this dialog' : `A message of this dialog${d.messages.length > 1 ? ` (message ${index} of ${d.messages.length})` : ''}`,
    steps: [
      bot.kind ? `Setup → Einstein Bots → ${kind.tab} tab → ${bot.label} (opens the bot builder)` : `Setup → Einstein Bots → ${bot.label} → Open in builder (${bot.version.replace(/^v/, 'Version ')})`,
      `Dialog: ${d.label}`,
      'Language list at the top of the builder: the language you translate into',
      'Dialog Translations tab',
      `Find the row: ${row}${tabRow ? ` (row ${tabRow} of ${1 + d.rows.length})` : part === 'message' && d.messages.length > 1 ? ` (message ${index} of ${d.messages.length})` : ''}, "${truncate(shown, 60)}"`,
    ],
    url: botTranslationsPath(where),
    // The rows have no text of their own in the primary language: autofill.js finds the row by its place.
    // rowCount: the rows the tab has for the dialog as saved; translations: this row's text in each language, to find
    // the row by it when the tab shows another number of rows.
    goto: botTextGoto(bot, d, part, message, index),
    // What the panel's Edit saves (issue #16, workbenchEdit.js workbenchTarget): the text's place in the Translations
    // file, and the languages the bot talks in (its primary one first).
    chat: {
      kind: bot.kind || 'bot',
      name: bot.name,
      version: bot.version || null,
      dialog: d.name,
      part: part === 'name' ? 'label' : 'message',
      messageId: part === 'name' ? null : message.id || null,
      path: part === 'name' ? null : message.path || null,
      languages: bot.conversationLanguages || [],
    },
    copy: shown,
    copyLabel: 'text',
    notes,
  };
}

/** The bot was not read, or the text is not in it: where a bot's text is translated, as context. */
function botContextResult(org, bot, hints, unread) {
  const where = bot ? botWhere(bot, null) : null;
  const kind = BOT_KIND[bot?.kind || org.botKind || 'bot'];
  return {
    key: 'area:chatbot',
    source: SOURCE.BOT_BUILDER,
    confidence: 'context',
    title: bot ? `${kind.name} ${bot.label}` : kind.name === 'Bot' ? 'Einstein bot' : `Einstein ${kind.lower}`,
    subtitle: `A ${kind.lower}'s dialog names and messages are translated in the bot builder`,
    steps: ['Bot builder → the dialog', 'Language list at the top of the builder: the language you translate into', 'Dialog Translations tab'],
    url: where ? botTranslationsPath(where) : null,
    notes: [unread ? `The ${kind.lower} was not read: ${unread}` : `This text is not a dialog name or message of the ${kind.lower} as saved. Save the ${kind.lower}, then click Refresh.`],
  };
}

/**
 * A text in the Einstein Bot Builder: a bot's (issue #140), a bot template's or a bot block's (issue #145). hints.chatPart: 'dialog' (a dialog name, in the dialog list or
 * the dialog's heading), 'message' (a message on the canvas or in Step Properties), 'translation' (a cell of the
 * Dialog Translations tab), 'builder' (the builder's own text: Next Step, Step Properties, tabs, buttons).
 */
function addBotResults(org, needle, hints, results, add) {
  demoteLabelsToPartial(results, CHAT_WHY);
  sameWordsOnly(results, 'Same words only: this is chatbot text.');
  const part = hints.chatPart || null;
  if (part === 'builder') {
    add(salesforceTextResult('sfdctext:botBuilder', 'confirmed', { subtitle: 'Text of the Einstein Bot Builder itself' }));
    return;
  }
  if (!needle) return;
  const bot = org.bot;
  if (!bot) {
    add(botContextResult(org, null, hints, org.botUnread || 'it is not in the page address.'));
    return;
  }
  const hits = findBotTexts(bot, needle, part === 'dialog' ? 'name' : part === 'message' ? 'message' : null, hints.chatDialogId || null);
  for (const h of hits) add(botTextResult(org, bot, h, hits.length === 1 ? 'confirmed' : 'exact'));
  if (hits.length) return;
  // A cell of the Dialog Translations tab that is not the bot's text: its column names (Dialog Step Type…).
  if (part === 'translation') {
    add(salesforceTextResult('sfdctext:botBuilder', 'confirmed', { subtitle: 'Text of the Einstein Bot Builder itself (Dialog Translations tab)' }));
    return;
  }
  add(botContextResult(org, bot, hints, null));
}

/** Field labels, object names… with the same words are coincidences when a page marker says what the text is. */
function sameWordsOnly(results, why) {
  for (const r of results) {
    if (r.confidence !== 'exact' && r.confidence !== 'confirmed') continue;
    r.confidence = 'partial';
    r.notes = [why, ...(r.notes || [])];
  }
}

// Messaging component texts, by their Translations name (Constants.Title, Constants.Options.ListItem.1.Title),
// and the second list of Translation Workbench → Messaging Component (scratch org, Dec 2026): Messaging Component
// Name (the component's name) or Constant Values (each row a constant: Constants.Title, Constants.Options.ListItem.Title).
const MSG_DEF_PARTS = { name: { value: 'MessageDefinitionLabel', text: 'Messaging Component Name' }, constant: { value: 'ConstantValues', text: 'Constant Values' } };

/** The components' texts equal to the text: [{ c, part: 'name' | 'constant', constant, language }]. */
function findComponentTexts(comps, needle) {
  const hits = [];
  for (const c of comps || []) {
    const langs = Object.entries(c.translations || {});
    if (chatNorm(c.label) === needle) hits.push({ c, part: 'name', language: null });
    else {
      const t = langs.find(([, x]) => x.label && chatNorm(x.label) === needle);
      if (t) hits.push({ c, part: 'name', language: t[0] });
    }
    for (const k of c.constants || []) {
      if (chatNorm(k.text) === needle) hits.push({ c, part: 'constant', constant: k, language: null });
      else {
        const t = langs.find(([, x]) => x.constants?.[k.name] && chatNorm(x.constants[k.name]) === needle);
        if (t) hits.push({ c, part: 'constant', constant: k, language: t[0] });
      }
    }
  }
  return hits;
}

/** What a constant is, from its Translations name: "title", "option 2". */
function constantWhat(name) {
  const opt = /^Constants\.\w+\.ListItem\.(\d+)\./.exec(name);
  if (opt) return `option ${opt[1]}`;
  return name === 'Constants.Title' ? 'title' : name.replace(/^Constants\./, '');
}

/** The card of one text of a messaging component: Translation Workbench → Messaging Component. */
function messagingComponentResult(org, { c, part, constant, language }, confidence, componentId) {
  const info = MSG_DEF_PARTS[part];
  const shown = part === 'name' ? c.label : constant.text;
  const wb = workbench(org, { component: 'Messaging Component', row: truncate(shown, 80), rows: [shown] });
  // The lists after Setup Component: Messaging Component (the component), then Object (its name or its constants).
  wb.steps.splice(3, 0, `Messaging Component: ${c.label}`, `Object: ${info.text}`);
  Object.assign(wb.goto, { messageDef: componentId || null, messageDefLabel: c.label, messageDefPart: info.value });
  const langs = Object.entries(c.translations || {})
    .filter(([, t]) => (part === 'name' ? t.label : t.constants?.[constant.name]))
    .map(([l]) => l);
  const notes = [];
  const lang = languageName(language);
  if (language) notes.push(language === org.userLanguage ? `You view Salesforce in ${lang}: the component shows this row's ${lang} translation.` : `The text is this row's ${lang} translation.`);
  const what = part === 'constant' ? constantWhat(constant.name) : null;
  const whatOf = (of) => (/^option /.test(what || '') ? `${what[0].toUpperCase()}${what.slice(1)} of ${of}` : `The ${what} of ${of}`);
  if (part === 'constant') notes.push(`${whatOf('the component')} (constant ${constant.name.replace(/\.\d+\./, '.')}).`);
  notes.push(langs.length ? `Translated into: ${langs.map(languageName).join(', ')}.` : 'No translations yet: the component sends this text in every language.');
  notes.push(`Setup → Messaging Components → ${c.label} changes the text itself.`);
  return {
    key: `msgcomp:${c.name}.${part === 'name' ? 'name' : constant.name}`,
    ...wb,
    // What the panel's Edit saves (issue #16, workbenchEdit.js workbenchTarget): the component's name or one constant,
    // with its primary text (Salesforce returns an untranslated constant with it).
    messaging: { name: c.name, part: part === 'name' ? 'label' : 'constant', constant: part === 'name' ? null : constant.name, master: shown },
    confidence,
    title: `Messaging component ${c.label}`,
    subtitle: part === 'name' ? 'The name of this messaging component' : whatOf('this messaging component'),
    copy: shown,
    copyLabel: 'text',
    notes,
  };
}

/** A text of a messaging component (its page in Setup, or one sent in a conversation). */
function addComponentResults(org, needle, hints, results, add, { onPage = false } = {}) {
  const comps = org.messagingComponents;
  if (!Array.isArray(comps)) return false;
  let hits = findComponentTexts(comps, needle);
  // On a component's own page: that component's texts first ("Yes" can be in many).
  const own = onPage && hints.chatComponent ? hits.filter((h) => normalize(h.c.label) === normalize(hints.chatComponent)) : [];
  if (own.length) hits = own;
  // The page's component Id names only that component's rows: another component is found by its name.
  for (const h of hits) add(messagingComponentResult(org, h, hits.length === 1 ? 'confirmed' : 'exact', own.length ? hints.chatComponentId || null : null));
  return hits.length > 0;
}

/** A messaging component's page in Setup (scrt_setup/messagingComponent.app). */
function addMessagingComponentPageResults(org, needle, hints, results, add) {
  demoteLabelsToPartial(results, CHAT_WHY);
  sameWordsOnly(results, 'Same words only: this is messaging component text.');
  if (!needle) return;
  if (addComponentResults(org, needle, hints, results, add, { onPage: true })) return;
  if (!Array.isArray(org.messagingComponents)) {
    add({
      key: 'area:messagingComponent',
      ...workbench(org, { component: 'Messaging Component' }),
      confidence: 'context',
      title: 'Messaging component',
      subtitle: 'Messaging components are translated in Translation Workbench → Messaging Component',
      notes: [`The messaging components were not read${org.messagingUnread ? `: ${org.messagingUnread}` : '.'}`],
    });
    return;
  }
  add(salesforceTextResult('sfdctext:messagingComponentPage', 'confirmed', { subtitle: 'Text of the messaging component page itself (headings, field names, buttons)' }));
}

/** The agent's conversation: what a person typed is saved with the conversation as record data. */
function personMessageResult(who) {
  return {
    key: 'chat:personMessage',
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'confirmed',
    title: `Record data: a message ${who} typed`,
    subtitle: 'This is data stored with the conversation, not a label',
    steps: [`${who[0].toUpperCase()}${who.slice(1)} typed this message. Salesforce saves it with the conversation as it was typed.`, 'Translation tools do not change messages people type in a conversation.'],
    url: null,
    notes: [],
  };
}

/**
 * A text in the agent's conversation (issue #140): a messaging session's or chat transcript's Conversation tab.
 * hints.chatSender: 'person' (the customer typed it), 'outbound' (the bot, an automatic message or an agent sent it;
 * hints.chatSenderName names who), 'system' (Salesforce's notices: "Chat started"…). hints.chatPart 'meta': the
 * sender's name and the time under a message. org.chatBots: the org's bots ({ Id, DeveloperName, MasterLabel }).
 */
function addConversationResults(org, needle, hints, results, add) {
  demoteLabelsToPartial(results, CHAT_WHY);
  sameWordsOnly(results, 'Same words only: this is a message in a conversation.');
  if (hints.chatSender === 'system') {
    add(salesforceTextResult('sfdctext:conversation', 'confirmed', { subtitle: 'A notice Salesforce adds to the conversation' }));
    return;
  }
  if (hints.chatPart === 'meta') {
    add({
      key: 'chat:meta',
      source: SOURCE.NOT_TRANSLATABLE,
      confidence: 'confirmed',
      title: 'Record data: the sender and the time of a message',
      subtitle: 'This is data stored with the conversation, not a label',
      steps: ['The name of the bot, agent or customer who sent the message, and when. Salesforce saves them with the conversation.', 'Translation tools do not change them.'],
      url: null,
      notes: [],
    });
    return;
  }
  if (hints.chatSender === 'person') {
    add(personMessageResult('the customer'));
    return;
  }
  if (!needle) return;
  const botsRead = Array.isArray(org.chatBots);
  const compsRead = Array.isArray(org.messagingComponents);
  const sender = hints.chatSenderName || '';
  const fromBot = (org.chatBots || []).some((b) => normalize(b.MasterLabel) === normalize(sender));
  const bot = org.bot;
  const botHits = bot ? findBotTexts(bot, needle, null, null) : [];
  for (const h of botHits) add(botTextResult(org, bot, h, botHits.length === 1 ? 'confirmed' : 'exact'));
  const compFound = addComponentResults(org, needle, hints, results, add);
  if (botHits.length || compFound) return;
  // Not the bot's and not a component's, sent by a Salesforce user (org.chatSenderIsUser): the agent typed it.
  // An automatic message (a channel's auto-response) has a sender that is no user. An agent can send a messaging
  // component too, so "typed" is said only once the components were read (issue #119). An unread bot list does not
  // change who the user is (an org without Einstein Bots never answers it): the card names it.
  const isUser = org.chatSenderIsUser === true && !fromBot;
  if (isUser && compsRead) {
    const typed = personMessageResult('the agent');
    if (!botsRead) typed.notes.push(notRead('The bots were', org.botListUnread));
    add(typed);
    return;
  }
  add(conversationContextResult(org, { sender, fromBot, botRead: fromBot && Boolean(bot), botsRead, compsRead, isUser }));
}

const notRead = (what, reason) => `${what} not read${reason ? `: ${reason}` : '.'}`;

/**
 * A message of a conversation that no bot or messaging component text matched: what was checked, and what was not
 * read. Nothing is said about a source that was not read (issue #119).
 */
function conversationContextResult(org, { sender, fromBot, botRead, botsRead, compsRead, isUser }) {
  const notes = [];
  if (!botsRead) notes.push(notRead('The bots were', org.botListUnread));
  else if (fromBot && !botRead) notes.push(notRead(`The bot ${sender} was`, org.botUnread));
  if (!compsRead) notes.push(notRead('The messaging components were', org.messagingUnread));
  if (org.usersUnread) notes.push(notRead('The users were', org.usersUnread));
  const channel = 'An automatic message of the channel is set up in Setup → Messaging Settings → the channel.';
  if (botRead) notes.push('A text the bot puts together when it runs (a variable, a record field) is not in its dialogs.');
  else if (isUser) notes.push(`${sender} is a user of this org. Translation tools do not change messages people type in a conversation.`);
  else if (!fromBot) {
    const userChecked = org.chatSenderIsUser === false;
    // Bots not read: the sender can be one, so nothing sends the reader to the channel's settings.
    if (!botsRead) {
      if (sender && userChecked) notes.push(`The sender ${sender} is not a user of this org.`);
    } else if (sender && userChecked) notes.push(`The sender ${sender} is not a bot or a user of this org: an automatic message of the channel is set up in Setup → Messaging Settings → the channel.`);
    else if (sender) notes.push(`The sender ${sender} is not a bot of this org.`, channel);
    else notes.push(channel);
  }
  const checked = [botRead && 'not a dialog name or message of the bot as saved', compsRead && 'not a messaging component'].filter(Boolean).join(', and ');
  return {
    key: 'area:conversation',
    source: SOURCE.CONTEXT,
    confidence: 'context',
    title: fromBot ? `A message the bot ${sender} sent` : 'A message sent to the customer',
    subtitle: checked ? `${checked[0].toUpperCase()}${checked.slice(1)}` : 'This text could not be checked against the org',
    steps: ["A bot's dialog names and messages: the bot builder → the dialog → Dialog Translations tab.", 'A messaging component: Translation Workbench → Messaging Component.'],
    url: null,
    notes,
  };
}

function pipelineViewResult() {
  return {
    key: 'sfdctext:pipelineView',
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'confirmed',
    title: 'List view name',
    subtitle: 'The view Pipeline Inspection shows (the name under the object name)',
    steps: [
      'This is the name of a list view on Opportunities. Translation Workbench and Rename Tabs and Labels do not list list view names.',
      'To show a name in another language: Pipeline Settings (gear icon) → Clone, name the copy in that language, then Pipeline Settings → Sharing Settings to share it with the users of that language.',
      'To rename it: Pipeline Settings (gear icon) → Rename.',
    ],
    url: null,
    notes: [],
  };
}

function pipelineRecordDataResult() {
  return {
    key: 'value:pipelineList',
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'context',
    title: 'Record data: a value in the Pipeline Inspection list',
    subtitle: 'A field value of the opportunity in this row (or of its account)',
    steps: [...RECORD_DATA_STEPS],
    url: null,
    notes: ['Picklist values (such as Stage) are listed above when one matches: those are translated in Translation Workbench → Picklist Value.'],
  };
}

/**
 * Pipeline Inspection: Salesforce's own page. The object name, view name, status line and list rows show org text.
 * Same-text custom labels and quick actions are coincidences everywhere on it.
 */
function addPipelineResults(areas, results, add, hints = {}, needle = '', org = {}, describes = []) {
  const why = `custom labels are not used in ${STANDARD_AREAS.pipelineInspection.what}.`;
  // A tile known by its page marker (issue #137): a pipeline change metric (Moved In, Increased…) cannot be
  // renamed; a forecast category tile is named where its rollup says.
  const tile = areas.has('pipelineMetric') ? forecastTile(hints) : null;
  if (tile?.change) {
    demoteLabelsToPartial(results, why);
    add(salesforceTextResult('sfdctext:pipelineInspection', 'confirmed', { subtitle: 'A pipeline change metric (Moved In, Increased, New…): admins cannot rename or translate it' }));
    return;
  }
  if (tile?.metric) {
    addForecastTileResults(org, tile, describes, results, add);
    return;
  }
  // A metric tile an admin renamed (Pipeline Inspection Setup → Define How Metrics Are Grouped), read from PipelineInspMetricConfig.
  const metric = areas.has('pipelineMetric') && needle ? (org.pipelineMetrics || []).find((m) => m.MasterLabel && normalize(m.MasterLabel) === needle) : null;
  if (metric) {
    demoteLabelsToPartial(results, 'this metric name was set in Pipeline Inspection Setup → Define How Metrics Are Grouped, not as a custom label.');
    add(pipelineMetricResult(org, metric));
    return;
  }
  // The object name above the view name: object/tab results were confirmed by confirmNames.
  if (areas.has('pipelineObjectName') && results.some((r) => /^(object|tab):/.test(r.key) && r.confidence === 'confirmed')) return;
  if (areas.has('pipelineView')) {
    demoteLabelsToPartial(results, 'the view name is a list view name, not a custom label.');
    add(pipelineViewResult());
    return;
  }
  demoteLabelsToPartial(results, why);
  for (const r of results) {
    if (!/^(qa|stdaction):/.test(r.key) || r.confidence === 'confirmed' || r.confidence === 'partial') continue;
    r.confidence = 'partial';
    r.notes = ['Same words only: the Pipeline Inspection buttons are Salesforce text, not quick actions.', ...(r.notes || [])];
  }
  const orgName = results.some((r) => r.confidence === 'confirmed' || r.confidence === 'exact');
  // List rows (with records, checked live: lightning-datatable inside runtime_pipeline_inspector-…-common-list).
  if (areas.has('pipelineGrid')) {
    const tags = hints.tags || [];
    // The Activity cell is Salesforce's activity chart ("No recent activity": runtime_sales_activities-activity-stacked-bar-chart…).
    if (tags.some((t) => /^runtime_sales_activities-/.test(t))) {
      add(standardTextResult('pipelineInspection', 'confirmed'));
      return;
    }
    if (tags.includes('th')) {
      // A column header that is no Opportunity field label is a column Pipeline Inspection adds (Alerts, Contacts,
      // Activity, Important). Field labels were confirmed in the main flow.
      if (orgName) return;
      const near = results.some((r) => r.key.startsWith('field:'));
      add(salesforceTextResult('sfdctext:pipelineColumn', near ? 'context' : 'confirmed', { subtitle: 'A column Pipeline Inspection adds to the list (Alerts, Contacts, Activity, Important)' }));
      return;
    }
    // A cell: a value of the opportunity or its account. Counts (Alerts, Contacts) are numbers, not text.
    if (!orgName && needle && !/^[\d\s.,%+-]*$/.test(needle)) add(pipelineRecordDataResult());
    return;
  }
  // Renamed metrics are matched by MasterLabel. Viewing another language, the tile shows the translation of a
  // renamed metric, which MasterLabel never holds. A row whose Language is the one you view holds that text in
  // MasterLabel (matched above): no translation there.
  const renamed = areas.has('pipelineMetric') && !isDefaultLanguage(org)
    ? (org.pipelineMetrics || []).filter((m) => m.MasterLabel && m.Language !== org.userLanguage)
    : [];
  // The translations of the renamed metrics in the language you view (background.js, Metadata API
  // Translations.pipelineInspMetricConfigs by DeveloperName): the tile whose text is one of them is that metric.
  const translations = Array.isArray(org.pipelineMetricTranslations) ? org.pipelineMetricTranslations : null;
  if (renamed.length && translations && needle) {
    const names = new Set(translations.filter((t) => t.label && normalize(t.label) === needle).map((t) => t.name));
    const hits = renamed.filter((m) => names.has(m.DeveloperName));
    if (hits.length) {
      demoteLabelsToPartial(results, 'this metric name was set in Pipeline Inspection Setup → Define How Metrics Are Grouped, not as a custom label.');
      for (const m of hits) {
        const mr = pipelineMetricResult(org, m);
        const lang = languageName(org.userLanguage);
        if (hits.length > 1) mr.confidence = 'exact';
        mr.notes = [hits.length > 1
          ? `You view Salesforce in ${lang}: ${hits.length} renamed metrics have this ${lang} translation. Same words only.`
          : `You view Salesforce in ${lang}: this tile shows the ${lang} translation from this row.`];
        add(mr);
      }
      return;
    }
  }
  // Translations read and none is the text: the tile is Salesforce's own metric name. Not read: every renamed
  // metric stays possible, so the tile is Salesforce text only as context and the renamed metrics are listed.
  const unresolved = translations ? [] : renamed;
  const renamedElsewhere = unresolved.length > 0;
  // Metric names not read (issue #128): a tile's text may be a name an admin gave it.
  const namesUnread = areas.has('pipelineMetric') && !Array.isArray(org.pipelineMetrics);
  const r = standardTextResult('pipelineInspection', areas.has('pipelineStatus') || orgName || renamedElsewhere || namesUnread ? 'context' : 'confirmed');
  if (areas.has('pipelineStatus')) {
    r.notes = ['"items" and "Filtered by" are Salesforce text. The filter names after them are field labels and values from your org.'];
  }
  // An admin can rename a metric (Pipeline Inspection Setup → Define How Metrics Are Grouped): that name has its own Workbench row.
  // A renamed metric whose name is the text was matched above; the note stays unless the org has none renamed.
  if (areas.has('pipelineMetric') && !(Array.isArray(org.pipelineMetrics) && !org.pipelineMetrics.length)) {
    r.notes = ['A metric name an admin set in Pipeline Inspection Setup → Define How Metrics Are Grouped is translated in Translation Workbench → Translate → Setup Component: Pipeline Inspection Metric Configuration (column "Pipeline Inspection Metric Custom Label"). Salesforce\'s own metric names are not listed there.'];
  }
  if (namesUnread) r.notes = ['The Pipeline Inspection metric names could not be read.', ...(r.notes || [])];
  add(r);
  for (const m of unresolved) {
    const mr = pipelineMetricResult(org, m);
    mr.confidence = 'context';
    mr.notes = [`You view Salesforce in ${languageName(org.userLanguage)}: a tile of a renamed metric shows its ${languageName(org.userLanguage)} translation from this row.`];
    add(mr);
  }
}

// The calendar list entry Salesforce names itself (My Events), by its fixed Id. Any other entry is a calendar
// a user created (from a list view, or a user's or resource's calendar). The My Calendars / Other Calendars
// headings are outside the list items (h2 in div.calendarPanelHeader): plain calendar text.
const MY_EVENTS_CALENDAR_ID = '03A0000000000000001';

function userCalendarResult() {
  return {
    key: 'sfdctext:calendarName',
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'context',
    title: 'Calendar name created by a user',
    subtitle: 'An entry in My Calendars / Other Calendars',
    steps: [
      'A user named this calendar when creating it (or it is a person\'s or resource\'s name). Translation tools do not change it.',
      'To change it: click the arrow next to the calendar → Edit (only its owner can).',
    ],
    url: null,
    notes: [],
  };
}

/** Calendar page: Salesforce's own text. Same-text labels, quick actions and objects are coincidences. */
function addCalendarResults(needle, areas, results, add) {
  demoteLabelsToPartial(results, `custom labels are not used in ${STANDARD_AREAS.calendar.what}.`);
  for (const r of results) {
    if (!/^(qa|stdaction|object):/.test(r.key) || r.confidence === 'confirmed' || r.confidence === 'partial') continue;
    r.confidence = 'partial';
    r.notes = ['Same words only: the Calendar page buttons are Salesforce text. The "New Event" button is not the NewEvent global action.', ...(r.notes || [])];
  }
  if (areas.has('calendarList') && needle && !areas.has('calendarOwn')) {
    add(userCalendarResult());
    return;
  }
  const orgName = results.some((r) => r.confidence === 'confirmed' || r.confidence === 'exact');
  add(standardTextResult('calendar', orgName ? 'context' : 'confirmed'));
}

function standardTextResult(area, confidence) {
  return {
    ...salesforceTextResult(`sfdctext:${area}`, confidence),
    notes: area === 'reportChart' ? ['The chart title is set on the Lightning page; report and field names come from the report.'] : [],
  };
}

// English path text for a path with no page marker (lightning-path): the step buttons and the generic last step.
const LWC_PATH_BUTTONS = [/^mark (.+) as complete$/, /^mark as current (.+)$/, /^mark (.+) as current$/, /^select closed (.+)$/];
const LWC_PATH_CLOSED = ['closed'];

/**
 * The fields a path step button names ("Mark Mid Stage as Complete", French "Marquer Mi-étape comme terminé(e)"):
 * fields whose label is a whole phrase of the button text, in any language. The record's path fields first; else
 * picklists, without a label that is part of a longer one found (Stage inside Mid Stage).
 */
function fieldsNamedInButton(org, needle, describes, record) {
  // The path is the record's: only its object's fields, when the record is known.
  const own = record?.object ? describes.filter((d) => d.name === record.object) : [];
  const hits = (own.length ? own : describes).flatMap((d) =>
    (d.fields || [])
      // 2 characters or more for Chinese and Japanese, as in matchType: 阶段 (Stage) is a whole word (issue #115).
      .map((f) => ({ d, f, l: displayLabels(d, f).map(normalize).filter((l) => l.length >= (HAN_KANA.test(l) ? 2 : 3) && wordContains(needle, l)) }))
      .filter((x) => x.l.length)
  );
  const onPath = hits.filter(({ d, f }) => pathsForRecord(org.paths, d.name, record).some((p) => p.SobjectProcessField === f.name));
  if (onPath.length) return onPath;
  const lists = hits.filter(({ f }) => f.type === 'picklist');
  return lists.filter((x) => !lists.some((y) => y !== x && y.l.some((ly) => x.l.every((lx) => lx !== ly && ly.includes(lx)))));
}

/** The path's final "Closed" chevron, when no path field on the page has a value with that label. */
function addClosedStepResult(org, needle, describes, results, add, record) {
  const pathFields = describes.flatMap((d) =>
    pathsForRecord(org.paths, d.name, record).map((p) => ({ d, f: (d.fields || []).find((f) => f.name === p.SobjectProcessField) }))
  ).filter((x) => x.f);
  const isValue = pathFields.some(({ f }) => (f.picklistValues || []).some((pv) => normalize(pv.label) === needle));
  // No path data: any matching picklist value may be the step.
  if (isValue || (!Array.isArray(org.paths) && results.some((r) => r.key.startsWith('picklist:') && r.confidence === 'exact'))) return false;
  add({
    ...standardTextResult('path', 'confirmed'),
    key: 'sfdctext:pathClosed',
    steps: [
      SALESFORCE_TEXT.step,
      'This final step groups the closed values. Once the record is closed, the step shows its closed value (e.g. Closed Won). That value is a picklist value: Translation Workbench → Picklist Value.',
    ],
  });
  demoteLabelsToPartial(results, 'the Closed step is Salesforce path text.');
  // Field labels, record types and values of other fields with the same word are coincidences (S-04: IsClosed, ForecastCategory, record type Closed).
  for (const r of results) {
    if (!/^(field|rt|picklist):/.test(r.key) || r.confidence === 'confirmed' || r.confidence === 'partial') continue;
    r.confidence = 'partial';
    r.notes = ['Same words only: the Closed step is Salesforce path text.', ...(r.notes || [])];
  }
  return true;
}

/** The title of a Report Chart component: typed in Lightning App Builder (or the report name when blank). */
function reportChartTitleResult(results) {
  const label = results.find((r) => r.source === SOURCE.CUSTOM_LABEL && !r.pkg && r.confidence === 'exact');
  return {
    key: 'sfdctext:reportChartTitle',
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: label ? 'context' : 'confirmed',
    title: 'Report chart title typed in Lightning App Builder',
    subtitle: 'Set on the Report Chart component of this Lightning page',
    steps: [
      label ? `If the title is {!$Label.c.${label.copy?.split('.').pop()}}, translate that custom label (listed above).` : 'A title typed as plain text is never translated.',
      'Setup → Custom Labels → New: create a label with this text, then add its translations.',
      'Lightning App Builder → click the report chart → set its Label to {!$Label.c.Your_Label} → Save.',
    ],
    url: SETUP.customLabels,
    copy: '{!$Label.c.Your_Label}',
    notes: ['With no title set, the chart shows the report name, which is not translated.'],
  };
}

function addStandardTextResults(org, needle, areas, describes, results, add, record, hints = {}) {
  // Heading of the error popup after a failed save ("We hit a snag.", Aura "Review the errors on this page.").
  // Its list below names fields and shows messages, which are looked up as usual.
  if (areas.has('errorPopoverHeader')) {
    add(salesforceTextResult('sfdctext:errorPopover', 'confirmed', { subtitle: 'Heading of the error popup Lightning shows when a save fails' }));
    demoteLabelsToPartial(results, 'the heading of the save error popup is Salesforce text.');
    return;
  }
  // Path parts are found by page marker (detectAreas), so the text can be in any language. A path with no
  // marker (lightning-path) is matched by its English words only: no page marker tells its parts apart.
  const noMarker = areas.has('pathNoMarker') && needle;
  const closed = areas.has('pathClosed') || (noMarker && LWC_PATH_CLOSED.includes(needle));
  if (closed && needle && addClosedStepResult(org, needle, describes, results, add, record)) return;
  const lwcButton = noMarker && LWC_PATH_BUTTONS.some((re) => re.test(needle));
  if ((areas.has('pathHeading') || areas.has('pathButton') || lwcButton || (noMarker && needle === 'guidance for success')) && needle) {
    add(standardTextResult('path', 'confirmed'));
    demoteLabelsToPartial(results, 'this is Salesforce path text.');
    // The button names the path field ("Mid Stage"): its label is translated like any field label.
    for (const { d, f } of areas.has('pathButton') || lwcButton ? fieldsNamedInButton(org, needle, describes, record) : []) {
      const r = fieldLabelResult(org, d, f, 'context');
      r.notes = [`The button shows this field's label ("${f.label}"). Translating the label changes the button text.`, ...r.notes];
      add(r);
    }
    return;
  }
  if (areas.has('calendarEvent')) {
    add(calendarEventResult());
    demoteLabelsToPartial(results, 'an event on the calendar shows its subject, not a custom label.');
    return;
  }
  if (areas.has('calendar')) {
    addCalendarResults(needle, areas, results, add);
    return;
  }
  if (areas.has('pipelineInspection')) {
    addPipelineResults(areas, results, add, hints, needle, org, describes);
    return;
  }
  if (areas.has('forecastColumn') && needle) {
    addForecastColumnResults(org, needle, results, add);
    return;
  }
  if (areas.has('timelineName') && needle) {
    addTimelineResults(org, needle, results, add);
    return;
  }
  if (areas.has('identityVerification') && needle && addVerificationResults(org, needle, hints, results, add)) return;
  // The value under a verify row's label: the record's own data, for the agent to compare with the caller's answer.
  if (areas.has('identityVerificationValue')) {
    demoteSameTextLabels(results, 'you pointed at a value of the record being verified, not at a label.');
    add({
      key: 'idv:value',
      source: SOURCE.NOT_TRANSLATABLE,
      confidence: 'confirmed',
      title: 'Value of the record being verified',
      subtitle: 'An identity verification screen shows the record\'s own data under each field label',
      steps: ['This is data stored on the record, not a label. Translation tools do not change it.'],
      notes: [],
    });
    return;
  }
  // The line under a timeline's name: which events and in what order (Health Cloud org, French: "Tous les événements •
  // Événement le plus récent").
  if (areas.has('timelineHeader')) {
    demoteLabelsToPartial(results, 'the line under a timeline name is Salesforce text.');
    add(salesforceTextResult('sfdctext:timelineHeader', 'confirmed', { subtitle: 'The filter and sort summary under an Industries Timeline name' }));
    return;
  }
  if (areas.has('inAppGuidance')) {
    addPromptResults(org, needle, hints, results, add);
    return;
  }
  if (areas.has('chatbot')) {
    addBotResults(org, needle, hints, results, add);
    return;
  }
  if (areas.has('messagingComponent')) {
    addMessagingComponentPageResults(org, needle, hints, results, add);
    return;
  }
  if (areas.has('conversation')) {
    addConversationResults(org, needle, hints, results, add);
    return;
  }
  if (areas.has('utilityBar')) {
    // The app's utility bar (App Manager → Utility Items), read from the org: a label typed there, or an item
    // that keeps the name Salesforce gives its component.
    const found = findUtilityItem(org.utilityBars, needle, hints.componentIds || []);
    if (found?.item.label) {
      demoteLabelsToPartial(results, 'this is a utility item label typed in App Manager, not a custom label.');
      add(utilityItemLabelResult(found));
      return;
    }
    if (found && !areas.has('utilityToDo')) {
      demoteLabelsToPartial(results, 'this utility item has no label of its own in App Manager: it shows the name Salesforce gives it.');
      add(utilityNameResult({
        subtitle: `Name Salesforce gives the ${found.item.component || found.item.id} utility item (${found.bar.app} app)`,
        notes: [`App Manager → ${found.bar.app} → Edit → Utility Items: its Label is empty, so the item shows Salesforce's name. A label typed there replaces it in every language.`],
      }, found.item.component, needle));
      return;
    }
    // To Do List: its Label field is locked in App Manager (checked live). Found by its component, in any language.
    if (areas.has('utilityToDo')) {
      demoteLabelsToPartial(results, `custom labels are not used in ${STANDARD_AREAS.utilityBar.what}.`);
      add(utilityNameResult({
        subtitle: 'Label of the To Do List utility',
        notes: ['Its Label field is locked in App Manager → the app → Edit → Utility Items.'],
      }, 'runtime_sales_todo_list:unifiedToDoListAuraWrapper', needle));
    } else {
      add(utilityLabelResult());
    }
    return;
  }
  if (areas.has('fileUpload')) {
    demoteLabelsToPartial(results, `custom labels are not used in ${STANDARD_AREAS.fileUpload.what}.`);
    add(standardTextResult('fileUpload', 'confirmed'));
    return;
  }
  for (const area of ['activityTimeline', 'duplicates', 'feed', 'reportChart', 'globalHeader']) {
    if (!areas.has(area)) continue;
    // Reminder and notification cards also show org text (event subjects, custom notification types):
    // say whose text the card frame is, without confirming the clicked words.
    if (area === 'globalHeader' && areas.has('headerNotification')) {
      demoteLabelsToPartial(results, `custom labels are not used in ${STANDARD_AREAS[area].what}.`);
      const r = standardTextResult(area, 'context');
      r.notes = ['Headings like "Event Reminder Notification" are Salesforce text. Event subjects and custom notification text in these cards come from your org.'];
      add(r);
      return;
    }
    if (area !== 'reportChart') demoteLabelsToPartial(results, `custom labels are not used in ${STANDARD_AREAS[area].what}.`);
    // Pointed at the report chart's own title (a heading): typed in App Builder, not Salesforce text.
    if (area === 'reportChart' && (hints.tags || []).some((t) => /^h[1-6]$/.test(t))) {
      add(reportChartTitleResult(results));
      return;
    }
    // Field labels, picklist values and record data inside these components are still listed above it.
    // Nothing from the org matched: the text is Salesforce's own, so say so plainly (confirmed).
    const orgName = results.some((r) => r.confidence === 'confirmed' || r.confidence === 'exact');
    add(standardTextResult(area, orgName ? 'context' : 'confirmed'));
    return;
  }
}

function demoteLabelsToPartial(results, why) {
  for (const r of results) {
    if (r.source !== SOURCE.CUSTOM_LABEL || r.confidence === 'confirmed') continue;
    r.confidence = 'partial';
    r.notes = [`Same words only: ${why}`, ...(r.notes || [])];
  }
}

/** "Object.Field" of the one field of the record's object that shows this label, else null. */
function fieldByShownLabel(describes, record, label) {
  const n = normalize(label);
  const d = describes.find((x) => x.name === record?.object) || describes[0];
  if (!n || !d) return null;
  const hits = (d.fields || []).filter((f) => displayLabels(d, f).some((l) => normalize(l) === n));
  return hits.length === 1 ? `${d.name}.${hits[0].name}` : null;
}

function addHelpIconResults(org, describes, confirmedFields, results, add, hints = {}, needle = '') {
  const fieldOf = (o, n) => {
    const d = describes.find((x) => x.name === o);
    return { d, f: d?.fields?.find((x) => x.name === n) };
  };
  const fields = confirmedFields.map((cf) => fieldOf(...cf.split('.'))).filter((x) => x.f);
  // No field in the path: targetCapture.js sends the help text itself as the text (the icon button's
  // aria-description, in the language you view) and the label shown beside the icon as hints.helpLabel.
  // Describes hold both in that language. Older content.js sent the label as the text.
  const withHelp = describes.flatMap((d) => (d.fields || []).filter((f) => f.inlineHelpText).map((f) => ({ d, f })));
  const label = normalize(hints.helpLabel || '');
  let byText = needle ? withHelp.filter(({ f }) => normalize(f.inlineHelpText) === needle) : [];
  if (!byText.length && label) byText = withHelp.filter(({ f }) => normalize(f.label) === label);
  if (!byText.length) {
    byText = results
      .filter((r) => r.key.startsWith('field:') && r.confidence === 'exact')
      .map((r) => fieldOf(...r.key.slice(6).split('.')))
      .filter((x) => x.f?.inlineHelpText);
  }
  const confidence = fields.length ? 'confirmed' : 'exact';
  for (const { d, f } of fields.length ? fields : byText) {
    const r = helpTextResult(org, d, f, confidence);
    if (!f.inlineHelpText) r.subtitle = 'Help text of this field';
    r.notes = ["You pointed at this field's help (i) icon.", ...r.notes];
    add(r);
    const labelCard = results.find((x) => x.key === `field:${d.name}.${f.name}`);
    if (labelCard) labelCard.confidence = 'context';
  }
  if (fields.length || byText.length) demoteSameTextLabels(results, "this is a field's help text, not a custom label.");
}

/** Pointed at a field's value (not its label) and the value is not one of its picklist values. */
function addRecordValueResults(org, d, f, results, add) {
  const key = `${d.name}.${f.name}`;
  if (results.some((r) => r.key.startsWith(`picklist:${key}.`) && r.confidence !== 'partial')) return;
  // A record type name is metadata (TW → Record Type), not typed data.
  if (f.name === 'RecordTypeId' && results.some((r) => r.key.startsWith(`rt:${d.name}.`) && r.confidence !== 'partial')) return;
  // A record alert category's name, and a template's texts on its page, are metadata (TW → Record Alert Category or
  // Template, issue #28), not typed data.
  const alertSetup = f.name === 'RecordAlertCategoryId' || ['RecordAlertTemplate', 'RecordAlertCategory'].includes(d.name);
  if (alertSetup && results.some((r) => r.key.startsWith('ralert:') && r.confidence === 'confirmed')) return;
  // Several values of a multi-select do not match one value: not typed data.
  if (f.type === 'multipicklist') return;
  // A single-select value that is not a value of the picklist (e.g. Lead Source "Example Referral").
  if (/picklist/.test(f.type || '') && f.name !== 'CurrencyIsoCode') {
    // Part of a real value (partial highlight, or a partial match of an inactive value): the value is in
    // the picklist, so do not flag it. Only a text that matches no value of the field at all is flagged.
    if (results.some((r) => r.key.startsWith(`picklist:${key}.`))) return;
    add(notInPicklistResult(d, f, !!org.valueSets?.[key]?.values));
    demoteSameTextLabels(results, 'you pointed at a value on the record, not at a label.');
    return;
  }
  // Data Translation is on for this field: that is the answer.
  const dt = results.find((r) => r.key === `data:${key}` && !r.off);
  if (dt) dt.confidence = 'confirmed';
  else add(recordValueResult(d, f));
  demoteSameTextLabels(results, 'you pointed at a value on the record, not at a label.');
}

/**
 * @param {object} input
 * @param {string} input.text   selected or clicked text
 * @param {object} input.hints  page metadata collected by targetCapture.js
 * @param {object} input.org    org-wide data (labels, objects, tabs, apps, validation rules, languages)
 * @param {object[]} input.describes  sObject describes for context objects (with quickActions)
 */
export function locate({ text, hints = {}, org = {}, describes = [], dataTranslations = [], record = null, pageUrls = [], pageComponent = null, listObject = null }) {
  text = pageText(text, [org, describes, dataTranslations, pageComponent]);
  const needle = normalize(text);
  const results = [];
  const add = (r) => r && results.push(r);
  const areas = detectAreas(hints);
  // The fields the clicked element names (e.g. sfdc:RecordField.Account.Industry)
  const confirmedFields = (hints.selectionNames || [])
    .map(parseSelectionName)
    .filter((s) => s && s.kind === 'RecordField' && s.object)
    .map((s) => `${s.object}.${s.name}`);
  // Highlights panel fields carry no RecordField name: the item's label names the field.
  if (areas.has('highlightsField') && !confirmedFields.length && hints.fieldPart) {
    const cf = fieldByShownLabel(describes, record, hints.highlightsLabel || (hints.fieldPart === 'label' ? text : null));
    if (cf) confirmedFields.push(cf);
  }

  if (needle) {
    // 1. Custom labels (master value, then existing translations)
    const translationsById = groupBy(org.labelTranslations || [], 'ExternalStringId');
    const labelsById = new Map((org.customLabels || []).map((l) => [l.Id, l]));
    for (const label of org.customLabels || []) {
      const mt = labelMatch(needle, label.Value);
      if (mt) add(customLabelResult(org, label, mt, translationsById.get(label.Id)));
    }
    // A user viewing the org's default language sees master values: a match on another language's
    // translation only is a coincidence (R-34: en_US user, package labels matched through sv/fr).
    const otherLanguage = (lang) => org.userLanguage && org.userLanguage === org.defaultLanguage && lang !== org.userLanguage;
    for (const tr of org.labelTranslations || []) {
      const label = labelsById.get(tr.ExternalStringId);
      const mt = label && labelMatch(needle, tr.Value);
      if (mt) add(customLabelResult(org, label, otherLanguage(tr.Language) ? 'partial' : mt, translationsById.get(label.Id), tr.Language));
    }

    // 2. Object names. Rename Tabs and Labels only lists objects that have a tab,
    // so internal objects (Name, LeadStatus, ChatterActivity...) are skipped.
    const tabByObject = new Map((org.tabs || []).filter((t) => t.SobjectName).map((t) => [t.SobjectName, t]));
    const gateOnTabs = Array.isArray(org.tabs) && org.tabs.length > 0;
    const matchedObjects = new Set();
    for (const obj of org.objects || []) {
      if (isNoiseObject(obj.name)) continue;
      if (gateOnTabs && !tabByObject.has(obj.name)) continue;
      const single = matchType(needle, obj.label);
      const plural = matchType(needle, obj.labelPlural);
      const mt = best(single, plural);
      if (mt) {
        matchedObjects.add(obj.name);
        add(objectResult(org, obj, mt, single !== 'exact' && plural === 'exact', tabByObject.get(obj.name)));
      }
    }

    // 3. Tabs not backed by an object
    for (const tab of org.tabs || []) {
      if (tab.SobjectName && matchedObjects.has(tab.SobjectName)) continue;
      if (tab.SobjectName) continue; // object tabs are renamed with the object
      const mt = matchType(needle, tab.Label);
      if (mt) add(tabResult(org, tab, mt));
    }

    // 4. Apps
    for (const app of org.apps || []) {
      if (app.Type && !/TabSet|CustomApplication|Lightning/i.test(app.Type)) continue;
      const mt = matchType(needle, app.Label);
      if (mt) add(appResult(org, app, mt));
    }

    // 4b. Product specification type names (issue #27): read on their Setup pages, or org-wide when nothing else
    // on the page confirmed the text (background.js).
    if (org.specTypes) addSpecTypeResults(org, needle, pageUrls, add);

    // 4c. Record alert category and template texts (issue #28): read on their pages, or org-wide when nothing else on
    // the page confirmed the text (background.js).
    if (org.recordAlerts) addRecordAlertResults(org, needle, pageUrls, add);

    // 4d. Data Cloud data connector texts (issue #24): org-wide, when nothing else on the page confirmed the text
    // (background.js).
    if (org.dataConnectors) addDataConnectorResults(org, needle, pageUrls, add);

    // 5. Validation rule messages (org-wide)
    for (const vr of org.validationRules || []) {
      const mt = matchType(needle, vr.ErrorMessage);
      if (mt) {
        const o = vr.EntityDefinition?.QualifiedApiName;
        const objLabel = (org.objects || []).find((x) => x.name === o)?.label;
        add(validationResult(org, vr, mt, objLabel));
      }
    }

    // The error popup of a failed save, viewing another language: the messages in it are translations (issue #83).
    if (areas.has('errorPopover') && !isDefaultLanguage(org)) addTranslatedValidationResults(org, needle, results, add);

    // 5b. Lookup filter messages of the lookup fields of the objects in play (issue #17)
    addLookupFilterResults(org, needle, add);

    // How exact an address's coordinates are (Contact.MailingGeocodeAccuracy: Address, City, Zip...). Record pages do not
    // show these values, so address headings only share words with them (issue #226). They count when you point at
    // the field itself, or for the whole text of a table cell (a row's first cell can be a th in the tbody; a column
    // header is in the thead) or of a value in a related list tile: those name no field.
    const onTags = hints.tags || [];
    const inTile = hints.listHeader === false && hints.fieldPart !== 'label' && !onTags.includes('dt');
    const inCell = !onTags.includes('thead') && (onTags.includes('td') || onTags.includes('tbody') || inTile);
    const accuracyValueShown = (d, f, mt) =>
      !/GeocodeAccuracy$/.test(f.name) || confirmedFields.includes(`${d.name}.${f.name}`) || (inCell && mt === 'exact');

    // 6. Context objects: fields, help text, picklists, record types, quick actions
    for (const d of describes) {
      for (const f of d.fields || []) {
        const lm = fieldLabelMatch(needle, d, f);
        if (lm) add(fieldLabelResult(org, d, f, lm));
        const hm = f.inlineHelpText && matchType(needle, f.inlineHelpText);
        if (hm) add(helpTextResult(org, d, f, hm));
        for (const pv of f.picklistValues || []) {
          const pm = matchType(needle, pv.label);
          if (pm && accuracyValueShown(d, f, pm)) add(picklistResult(org, d, f, pv, pm));
        }
        // Inactive values (from the field metadata; describe has active values only). Records still show them.
        for (const v of org.valueSets?.[`${d.name}.${f.name}`]?.values || []) {
          if (v.active || (f.picklistValues || []).some((pv) => pv.value === v.value)) continue;
          const pm = matchType(needle, v.label);
          if (pm && accuracyValueShown(d, f, pm)) add(picklistResult(org, d, f, { label: v.label, value: v.value, active: false }, pm));
        }
      }
      for (const rt of d.recordTypeInfos || []) {
        if (rt.master) continue;
        const mt = matchType(needle, rt.name);
        if (mt) add(recordTypeResult(org, d, rt, mt));
      }
      for (const qa of d.quickActions || []) {
        const mt = matchType(needle, qa.label);
        // Object actions are "Account.Demo_New_Case"; a name without a dot is a global action
        // (bug: Demo_Service_Task was shown as Object: Account).
        const global = !String(qa.name || '').includes('.');
        if (!mt) continue;
        // Salesforce's standard global actions are not listed in TW → Action (SB-10 review).
        if (global && isStandardGlobalAction(org, qa.name)) add(standardActionResult('Global', globalActionName(org, qa.name), mt, qa.label));
        // Feed actions in the describe (Contact: FeedItem.TextPost, ContentNote...): Salesforce's own (SB-04, R-20).
        else if (String(qa.name).startsWith('FeedItem.')) add(standardActionResult('FeedItem', String(qa.name).slice(9), mt, qa.label));
        // TW → Action has an Object option "Global" (value Global) for these.
        else add(quickActionResult(org, global ? 'Global' : d.name, global ? 'Global' : d.label, qa, mt));
      }
    }

    // 6b. Data Translation: record values (e.g. a Product's Name), master value then translations
    for (const dt of dataTranslations) {
      for (const f of dt.fields) {
        const mt = dt.parent && matchType(needle, dt.parent[f.name]);
        if (mt) add(dataResult(org, dt, f, mt, null));
        for (const row of dt.rows) {
          const rm = matchType(needle, row[f.name]);
          if (rm) add(dataResult(org, dt, f, rm, row));
        }
      }
    }

    // 6c. Path guidance ("Guidance for Success")
    pathResults(org, needle, areas, describes, add, text, record);
  }

  // Path chevrons show the path field's picklist values (bug: Mid Stage "Sketch" ranked below acme__Pkg_Sketch).
  if (areas.has('path') && !areas.has('pathGuidance')) confirmPathValues(org, describes, results, record);

  // Navigation bar items are object, tab and app names, never custom labels.
  if (areas.has('navTab')) confirmNames(results, /^(object|tab|app):/, 'navigation bar items show object, tab and app names, not custom labels.');
  if (areas.has('appName')) confirmNames(results, /^app:/, 'the app name comes from the app, not from a custom label.');
  // A standard tab that matched no object, tab or app name is Salesforce's own tab (nav items: data-id="home",
  // sfdc:TabDefinition.standard-home; R-67 "Calendar", sfdc:TabDefinition.standard-Event, whose object is "Event").
  const stdTab =
    (hints.selectionNames || []).map((s) => /^sfdc:TabDefinition\.standard-(\w+)$/.exec(s)?.[1]).find(Boolean) ||
    (hints.attrs?.['data-id'] === 'home' ? 'home' : null);
  // An object tab says so only when the object names were loaded (else a renamed object would look like Salesforce's).
  const tabKnown = stdTab === 'home' || (Array.isArray(org.objects) && org.objects.length > 0);
  if (areas.has('navTab') && stdTab && tabKnown && !results.some((r) => /^(object|tab|app):/.test(r.key) && ['confirmed', 'exact'].includes(r.confidence))) {
    const shown = String(text || '').trim().slice(0, 60) || stdTab;
    add(salesforceTextResult(`sfdctab:${stdTab}`, 'confirmed', { subtitle: `Standard tab ${shown}` }));
    demoteLabelsToPartial(results, `the ${shown} tab is named by Salesforce, not by a custom label.`);
  }
  // The object name above the record name in the highlights panel (bug: "Account" ranked below custom labels).
  if (areas.has('highlights')) confirmNames(results, /^object:/, 'the highlights panel shows the object name, not a custom label.');
  // Pipeline Inspection: the small heading above the view name is the object's plural name.
  if (areas.has('pipelineObjectName')) confirmNames(results, /^(object|tab):/, 'Pipeline Inspection shows the object name above the view name, not a custom label.');
  // Pipeline Inspection list: a column header is an Opportunity field label.
  if (areas.has('pipelineGrid') && (hints.tags || []).includes('th')) {
    confirmNames(results, /^field:Opportunity\./, 'the Pipeline Inspection columns show field labels, not custom labels.');
  }

  // A field label in a related list row ("Stage:" in an Opportunities tile): the child object's field.
  const onRowLabel = hints.fieldPart === 'label' || (hints.tags || []).includes('dt');
  if (areas.has('relatedListRow') && listObject && onRowLabel) {
    const hits = results.filter((r) => r.key.startsWith(`field:${listObject}.`) && r.confidence === 'exact');
    if (hits.length === 1) {
      hits[0].confidence = 'confirmed';
      hits[0].notes = [`A field shown in the ${listObject} related list rows.`, ...(hits[0].notes || [])];
      demoteSameTextLabels(results, 'related list rows show field labels, not custom labels.');
      for (const r of results) if (r.key.startsWith('vr:')) r.confidence = 'partial';
    }
  }

  // Salesforce's own text in standard record page components.
  addStandardTextResults(org, needle, areas, describes, results, add, record, hints);
  // Reports, dashboards and the report type picker (#138): the part the page marker names.
  addAnalyticsResults(org, needle, text, hints, results, add);

  // 7. Page metadata (buttons, sections, flows, custom components)
  // Clicked a Lightning App Builder component whose label was read from the page metadata.
  const labelHits = results.filter((r) => r.source === SOURCE.CUSTOM_LABEL);
  const pageHandled = pageComponent ? applyPageComponent(org, results, add, pageComponent) : false;
  let defaultTab = false;
  if (pageHandled) {
    // The page metadata explained the text.
  } else if (areas.has('lightningPageTab') && onDefaultRecordPage(hints)) {
    // A tab of the record page Salesforce provides (no FlexiPage to read): Salesforce's own tab name (#63).
    add(defaultPageTabResult());
    demoteSameTextLabels(results, 'this tab is on the record page Salesforce provides, which shows Salesforce tab names, not custom labels.');
    defaultTab = true;
  } else if (areas.has('fieldSection') && labelHits.length) {
    // Page metadata not readable: no extra card (it confused testers). Only the text matches: say that, and how to check.
    for (const r of labelHits) r.notes = ['This label has the header’s text. Change its translation, then reload the page: a header that uses this label shows the new text.', ...(r.notes || [])];
  } else if (areas.has('fieldSection')) {
    add({
      key: 'area:fieldSection',
      source: SOURCE.CONTEXT,
      confidence: 'context',
      title: 'Dynamic Forms field section header',
      subtitle: 'Its label is set in Lightning App Builder',
      steps: [
        'If the section label is {!$Label.…}, translate that custom label.',
        'If it is plain text, it is not translated: replace it with a custom label.',
      ],
      url: SETUP.customLabels,
      notes: ['It is not a page layout section, so Translation Workbench → Layout Section does not change it.'],
    });
  }

  // An identity verification field label sits in a flow screen but is no flow text (#26): no "Flow screen text" card.
  const verificationHit = results.some((r) => r.key.startsWith('idv:'));
  for (const r of hintResults(org, hints, describes, areas, String(text || '').trim(), pageHandled, pageComponent, defaultTab)) {
    if (verificationHit && r.key === 'area:flow') continue;
    const existing = results.find((x) => x.key === r.key);
    if (!existing) add(r);
    else if (CONFIDENCE_RANK[r.confidence] < CONFIDENCE_RANK[existing.confidence]) existing.confidence = r.confidence;
  }
  // 7b. Org-wide search (#24): page layout sections, buttons and screen flows of the whole org, not only this page's.
  if (needle && org.orgIndex) addOrgWideResults(org, needle, String(text || ''), describes, results, add, inNamespace(pageComponent?.props?.flowName, org.namespace) || null);
  // A page layout section header is translated in TW → Layout Section; layouts cannot use custom labels.
  // Also a standard section name (sfsection:, Salesforce text): it is no custom label either.
  if (results.some((r) => (r.key === 'area:layoutSection' || r.key.startsWith('section:') || r.key.startsWith('sfsection:')) && r.confidence === 'confirmed')) {
    demoteLabelsToPartial(results, 'page layout section names are not custom labels.');
  }
  if (areas.has('richText')) demoteSameTextLabels(results, 'a Rich Text component shows typed text, not a custom label.');

  // Boost matches confirmed by the clicked element (confirmedFields, above).
  const aboutField = (r, cf) => r.key.endsWith(cf) || r.key.includes(cf + '.');
  for (const r of results) {
    if (r.confidence === 'exact' && confirmedFields.some((cf) => aboutField(r, cf))) r.confidence = 'confirmed';
  }
  // A value of one field: another field's picklist or global value set value with the same words is a
  // coincidence (R-62: Lead Source value matched GVS Demo Source of Lead.Demo_Source__c).
  if (hints.fieldPart === 'value' && confirmedFields.length) {
    const [o, fName] = confirmedFields[0].split('.');
    const shown = describes.find((x) => x.name === o)?.fields?.find((x) => x.name === fName)?.label || fName;
    for (const r of results) {
      if (!r.key.startsWith('picklist:') || confirmedFields.some((cf) => r.key.startsWith(`picklist:${cf}.`)) || ['partial', 'confirmed'].includes(r.confidence)) continue;
      r.confidence = 'partial';
      r.notes = [`Same words only: you pointed at the ${shown} field.`, ...(r.notes || [])];
    }
    // Part of this field's value highlighted (R-02: "OLD" of "EX OLD"): its value card is the answer,
    // not one of many similar texts.
    // Only values that contain the highlighted text ("USD - U.S. Dollar" contains a value: not this case).
    const prefix = `picklist:${confirmedFields[0]}.`;
    const fieldDesc = describes.find((x) => x.name === o)?.fields?.find((x) => x.name === fName);
    const values = [...(fieldDesc?.picklistValues || []), ...(org.valueSets?.[confirmedFields[0]]?.values || [])];
    const own = (r) => r.key.startsWith(prefix);
    const holdsNeedle = (r) => values.some((v) => v.value === r.key.slice(prefix.length) && normalize(v.label).includes(needle));
    if (needle && !results.some((r) => own(r) && r.confidence !== 'partial')) {
      for (const r of results) {
        if (!own(r) || !holdsNeedle(r)) continue;
        r.confidence = 'context';
        r.notes = ['You highlighted part of this value.', ...(r.notes || [])];
      }
    }
  }
  // The value of the Record Type field is a record type name (e.g. "Example Accounts" under Account Record Type).
  for (const cf of hints.fieldPart === 'label' ? [] : confirmedFields) {
    const [o, fName] = cf.split('.');
    if (fName !== 'RecordTypeId') continue;
    for (const r of results) {
      if (!r.key.startsWith(`rt:${o}.`) || r.confidence !== 'exact') continue;
      r.confidence = 'confirmed';
      r.notes = ["You pointed at this record's Record Type.", ...(r.notes || [])];
    }
  }
  // A field's error message (dev org: a validation rule's message under the field in the edit form): an
  // active rule of that object with this message is the answer; the field's label and value are not.
  const onError = hints.fieldPart === 'error';
  if (onError) {
    const objs = new Set(confirmedFields.map((cf) => cf.split('.')[0]));
    const [eo, ef] = (confirmedFields[0] || '').split('.');
    const shown = ef ? describes.find((d) => d.name === eo)?.fields?.find((f) => f.name === ef)?.label || ef : null;
    let found = false;
    for (const r of results) {
      if (!r.key.startsWith('vr:') || r.confidence !== 'exact') continue;
      const o = r.goto?.object;
      if (objs.size && !objs.has(o)) continue;
      r.confidence = 'confirmed';
      r.notes = [`You pointed at the error message${shown ? ` shown under the field ${shown}` : ''}.`, ...(r.notes || [])];
      found = true;
    }
    let filterFound = false;
    // A lookup filter's error message shows under its lookup field (dev org: "Pick an account that is not
    // blocked." under Widget Account on Save), in the language you view.
    for (const r of results) {
      // Already confirmed by the pass above (its key names the field), or exact.
      if (r.key !== `lf:${eo}.${ef}.error` || r.confidence === 'partial') continue;
      r.confidence = 'confirmed';
      r.notes = [`You pointed at the error message shown under the field ${shown}.`, ...(r.notes || [])];
      filterFound = true;
    }
    // Viewing another language, the message is its translation, which ErrorMessage (the master text) never
    // holds (dev org, French): the field's own active rules are the answer. In the default language a message
    // that differs from every rule is Salesforce's own ("Complete this field."), so nothing is added then.
    // ErrorDisplayField holds the field's label in the user's language (dev org: "Couleur de peinture").
    const fieldLabels = ef ? [shown, org.masterDescribes?.[eo]?.fields?.find((f) => f.name === ef)?.label] : [];
    const onField = ef ? errorRulesOfField(org, eo, ef, fieldLabels) : [];
    // A confirmed lookup filter message is the answer: the field's rules are not listed beside it.
    if (!found && !filterFound && onField.length && !isDefaultLanguage(org) && !SF_FIELD_ERRORS.includes(needle)) {
      const objLabel = describes.find((d) => d.name === eo)?.label;
      // The rule's message in this language (CustomObjectTranslation) equals the text: confirmed. Otherwise
      // the text can also be Salesforce's own required-field message in this language, so the field's rules
      // are listed as the rules that show their message there.
      const exact = onField.filter((vr) => normalize(validationTranslation(org, vr) || '') === needle);
      for (const vr of exact.length ? exact : onField) {
        const r = validationResult(org, vr, exact.length ? 'confirmed' : 'context', objLabel);
        r.subtitle = `"${truncate(String(text || '').trim(), 100)}"`;
        r.notes = [
          exact.length
            ? `You pointed at the error message shown under the field ${shown}: this rule's ${languageName(org.userLanguage)} translation.`
            : `You pointed at an error message shown under the field ${shown}. ${onField.length > 1 ? `These ${onField.length} active rules show their message there.` : 'This active rule shows its message there.'}`,
          `Its master text is "${truncate(vr.ErrorMessage, 120)}".`,
          ...r.notes,
        ];
        add(r);
      }
      found = true;
    }
    if (found) demoteSameTextLabels(results, 'this is a validation rule message, not a custom label.');
    else if (filterFound) demoteSameTextLabels(results, 'this is a lookup filter message, not a custom label.');
  }
  // Help (i) icon of a field: its help text, not the label (bug: "Help Demo Title" matched labels only).
  if (areas.has('helpIcon')) addHelpIconResults(org, describes, confirmedFields, results, add, hints, needle);
  // The record name in the highlights panel is the Name field's value.
  if (areas.has('recordTitle')) {
    const d = describes.find((x) => x.name === record?.object) || describes[0];
    const f = d?.fields?.find((x) => x.name === 'Name');
    if (f) {
      addRecordValueResults(org, d, f, results, add);
      results.find((r) => r.key === `value:${d.name}.Name`)?.notes.push('This is the record name shown at the top of the page.');
    }
  }

  // Clicked a record value in a field that supports Data Translation (never for a click on the label).
  const onLabel = hints.fieldPart === 'label';
  for (const cf of onLabel || onError ? [] : confirmedFields) {
    if (results.some((r) => aboutField(r, cf) && r.confidence !== 'partial')) continue;
    const [o, fName] = cf.split('.');
    const dt = dataTranslations.find((x) => x.object === o);
    const f = dt?.fields.find((x) => x.name === fName);
    if (f) add(dataResult(org, dt, f, 'context', null));
    else if (!dt && DATA_TRANSLATION_FIELDS[o]?.includes(fName) && Array.isArray(org.objects)) add(dataOffResult(o, fName));
  }
  // Clicked a record value: also list org-built translation objects (e.g. Demo_Translations__c).
  for (const cf of onLabel || onError ? [] : confirmedFields) {
    if (results.some((r) => aboutField(r, cf) && r.confidence !== 'partial' && !r.key.startsWith('data:'))) continue;
    const d = describes.find((x) => x.name === cf.split('.')[0]);
    for (const child of d?.translationChildren || []) {
      const label = child.label || (org.objects || []).find((x) => x.name === child.object)?.labelPlural;
      add(customTranslationResult(d, { ...child, label }, record));
    }
  }
  // Clicked inside a field but the text matched nothing about it (e.g. "Name" vs. describe label "Full Name").
  // A 'partial' card for the field ("Phone" vs. "Account Phone") is replaced: finalize keeps the better card.
  const fieldPart = hints.fieldPart || null;
  for (const cf of confirmedFields) {
    const [o, fName] = cf.split('.');
    const d = describes.find((x) => x.name === o);
    const f = d?.fields?.find((x) => x.name === fName);
    if (!f) continue;
    if (fieldPart === 'value') addRecordValueResults(org, d, f, results, add);
    // On a value, the field's label card is still listed below the value answer.
    const covers = (r) => aboutField(r, cf) && r.confidence !== 'partial' && !(fieldPart === 'value' && /^(value|data):/.test(r.key));
    if (fieldPart !== 'label' && results.some(covers)) continue;
    if (fieldPart === 'label') {
      // Pointed at the field's label: the page proves it, whatever the describe label says.
      const existing = results.find((r) => r.key === `field:${cf}` && r.confidence !== 'partial');
      if (existing) existing.confidence = 'confirmed';
      else {
        const r = fieldLabelResult(org, d, f, 'confirmed');
        r.notes = [fieldLabelNote("You pointed at this field's label.", d, f, hints), ...r.notes];
        add(r);
      }
      demoteSameTextLabels(results, 'record page field labels come from the field, not from custom labels.');
      continue;
    }
    // An error message whose rule was found: the field's label is not what you pointed at.
    if (fieldPart === 'error' && results.some((x) => x.key.startsWith('vr:') && ['confirmed', 'context'].includes(x.confidence))) continue;
    const r = fieldLabelResult(org, d, f, 'context');
    r.notes = [fieldLabelNote(fieldPart === 'error' ? 'You pointed at an error message under this field.' : 'You pointed inside this field.', d, f, hints), ...r.notes];
    add(r);
  }
  // The label on the page names the field's Step 2 row ("Lead Status", API label "Status"): issue #109.
  const pageLabel = hints.highlightsLabel || (hints.fieldPart === 'label' ? String(text || '').trim() : null);
  for (const cf of pageLabel ? confirmedFields : []) {
    // Every card of the field: a similar-text one can be listed beside the confirmed one.
    for (const r of results.filter((x) => x.key === `field:${cf}` && x.goto?.shownLabels)) {
      const { fieldLabel, shownLabels } = r.goto;
      // A whole label goes first. Highlighted text can be a part of it ("hone"): that is only a last try.
      const whole = normalize(pageLabel).includes(normalize(fieldLabel)) || shownLabels.some((l) => normalize(l) === normalize(pageLabel));
      r.goto = { ...r.goto, shownLabels: [...new Set(whole ? [pageLabel, ...shownLabels] : [...shownLabels, pageLabel])] };
      // The card names the same row: "Phone", not "Account Phone". In another language the row names are not the page's.
      if (whole && isDefaultLanguage(org) && normalize(pageLabel) !== normalize(fieldLabel)) {
        r.steps = r.steps.map((s) => s.replace(`find "${fieldLabel}", change it`, () => `find "${pageLabel}" (API label "${fieldLabel}"), change it`));
      }
    }
  }

  // Setup pages show Salesforce's own text. Custom labels are not used there, so a label
  // with the same words is a coincidence (bug: "Export" heading matched the acme__Pkg_Export label).
  // The bot builder and a messaging component's page are Setup pages: their cards say what the text is (#140).
  const chatPage = ['chatbot', 'messagingComponent'].some((a) => areas.has(a));
  // A Decision Explainer message template (#25): read when on its Setup page or when nothing else was confirmed.
  // On its Setup page the message is the admin's text, not Salesforce's.
  const explanationHit = !!needle && Array.isArray(org.explanationTemplates) && addExplanationResults(org, text, results, add);
  if (isSetupPage(pageUrls) && !chatPage && !explanationHit) {
    for (const r of results) {
      if (r.source !== SOURCE.CUSTOM_LABEL) continue;
      r.confidence = 'partial';
      r.notes = ['Same words only: Setup pages do not show custom labels.', ...(r.notes || [])];
    }
    // Object Manager lists the object's own metadata (A-27: the "Paint Color" field label in Fields &
    // Relationships also got a Salesforce text card): a same-text match of it is not Salesforce text.
    const inObjectManager = pageUrls.some((u) => /\/lightning\/setup\/ObjectManager\/[A-Za-z0-9_]+\//.test(u || ''));
    const own = new Set(describes.map((d) => d.name));
    const ownMetadata = (r) =>
      ['exact', 'confirmed'].includes(r.confidence) &&
      ([...own].some((o) => new RegExp(`^(field|help|picklist|rt|qa):${o}\\.`).test(r.key)) || (r.key.startsWith('vr:') && own.has(r.goto?.object)));
    const specTypeName = results.some((r) => /^(spectype|ralert|dconn):/.test(r.key) && r.confidence === 'confirmed');
    // A record's Sharing Detail page is a Setup page (…salesforce-setup.com/p/share/…), but its Reason column shows an
    // Apex sharing reason's label, which an admin typed (issue #19).
    // Only there: elsewhere in Setup the same words are Salesforce's (a reason could be named "Read Only").
    const sharingPage = pageUrls.some((u) => {
      try {
        return new URL(u).pathname.startsWith('/p/share/');
      } catch {
        return false;
      }
    });
    const sharingReason = sharingPage && results.some((r) => r.key.startsWith('sr:') && r.confidence === 'exact');
    if (!(inObjectManager && results.some(ownMetadata)) && !specTypeName && !sharingReason) add(setupTextResult());
  }

  const idx = org.orgIndex;
  // lookedUp: the text as compared, without a list count (pageText): Check this page tells counts from numbered labels by it.
  return { ...finalize(results, areas, describes.map((d) => d.name), { layouts: !!idx?.layouts, buttons: !!idx?.buttons, flows: !!idx?.flows, fieldSets: !!idx?.fieldSets, sharingReasons: !!idx?.sharingReasons, workflowTasks: !!idx?.workflowTasks }), lookedUp: text };
}

// ---------- reports, dashboards and report types (#138) ----------
// targetCapture.js (analyticsTarget) names the clicked part by its page marker; background.js reads the report or dashboard
// describe (master text, analyticsApi.js) into org.analytics. Each part is its own Translation Workbench component.

const ANALYTICS_WHY = 'report and dashboard texts are translated in Translation Workbench, not with custom labels.';

function analyticsCard(org, { key, component, aspect, row, rowId, title, subtitle, notes = [] }) {
  const wb = workbench(org, { component, aspect, row, rowId });
  if (!isDefaultLanguage(org)) notes = [`Translation Workbench lists the row by its ${languageName(org.defaultLanguage)} text: "${truncate(row, 100)}".`, ...notes];
  return { key, ...wb, confidence: 'confirmed', title, subtitle, copy: row, notes };
}

// Bucket fields, summary formulas, row-level formulas and charts have no Id the page or the describe shows.
const SAME_TEXT_ROWS = 'Each report has its own row. Rows with the same text belong to other reports: Translation Workbench does not show which report a row belongs to.';

function reportNameResult(org, rep, notes = []) {
  return analyticsCard(org, {
    key: `report:${rep.id}`,
    component: 'Report',
    aspect: 'Name Field Label',
    row: rep.name,
    rowId: rep.id,
    title: `Report name: ${rep.name}`,
    subtitle: 'Translation Workbench → Report',
    notes,
  });
}

function reportTypeResult(org, rt, notes = []) {
  if (!rt.custom) {
    return salesforceTextResult(`sfdctext:reportType:${rt.type}`, 'confirmed', {
      subtitle: `Standard report type ${rt.label}`,
      notes: ['A standard report type built on a custom object shows that object\'s name: translate the object name in Rename Tabs and Labels.', ...notes],
    });
  }
  // In another language the label is translated: the row is the master label, when it was read.
  const masterKnown = !!rt.master || isDefaultLanguage(org);
  const row = rt.master || rt.label;
  const r = analyticsCard(org, {
    key: `reportType:${rt.type}`,
    component: 'Custom Report Type',
    aspect: 'Field Label',
    row: masterKnown ? row : null,
    title: `Custom report type: ${row}`,
    subtitle: 'Translation Workbench → Custom Report Type',
    notes,
  });
  if (!masterKnown) {
    r.steps.push(`Find the row: its ${languageName(org.defaultLanguage)} text`);
    r.notes = [`Its ${languageName(org.defaultLanguage)} label was not read: find the row by that text (API name ${rt.type}).`, ...r.notes.filter((n) => !n.startsWith('Translation Workbench lists the row by'))];
    r.copy = rt.type;
  }
  // A second list under Setup Component picks the report type itself, a column or a layout section (dev org).
  r.steps.splice(r.steps.findIndex((st) => st.startsWith('Setup Component')) + 1, 0, 'Custom Report Type: Custom Report Type');
  r.goto.crtEntity = 'CustomReportType';
  return r;
}

/** A report column header: a bucket field or a formula of the report (a field column is the field's own label). */
function reportColumnResult(org, rep, column) {
  const where = `In the report ${rep.name}`;
  const bucket = rep.buckets.find((b) => b.key === column);
  if (bucket) return analyticsCard(org, { key: `bucket:${rep.id}.${column}`, component: 'Report Bucket Field', row: bucket.label, title: `Bucket field: ${bucket.label}`, subtitle: where, notes: [SAME_TEXT_ROWS] });
  const summary = rep.summaryFormulas.find((f) => f.key === column);
  if (summary) return summaryFormulaResult(org, rep, summary);
  const formula = rep.rowFormulas.find((f) => f.key === column);
  if (formula) return analyticsCard(org, { key: `rowFormula:${rep.id}.${column}`, component: 'Report Row-Level Formula', row: formula.label, title: `Row-level formula: ${formula.label}`, subtitle: where, notes: [SAME_TEXT_ROWS] });
  return null;
}

function summaryFormulaResult(org, rep, f) {
  return analyticsCard(org, {
    key: `summaryFormula:${rep.id}.${f.key}`,
    component: 'Report Custom Summary Formula',
    aspect: 'Name Field Label',
    row: f.label,
    title: `Custom summary formula: ${f.label}`,
    subtitle: `In the report ${rep.name}`,
    notes: [SAME_TEXT_ROWS],
  });
}

function reportChartResult(org, rep, canvas = false) {
  const notes = [SAME_TEXT_ROWS];
  // The chart is one picture: the click cannot fall on its title alone. Its axis titles are column names.
  if (canvas) {
    const axes = rep.chartGroupings.map((g) => rep.buckets.find((b) => b.key === g)?.label).filter(Boolean);
    notes.unshift(`The chart is drawn as one picture: this card is its title. Its axis titles are the names of the columns it groups by${axes.length ? ` (bucket field ${axes.map((x) => `"${x}"`).join(', ')}, listed below)` : ''}, and its values are record data.`);
  }
  return analyticsCard(org, { key: `reportChart:${rep.id}`, component: 'Report Chart', row: rep.chartTitle, title: `Report chart title: ${rep.chartTitle}`, subtitle: `The chart of the report ${rep.name}`, notes });
}

function dashboardResult(org, dash, aspect, notes = []) {
  const description = aspect === 'Description';
  return analyticsCard(org, {
    key: `dashboard:${dash.id}${description ? ':description' : ''}`,
    component: 'Dashboard',
    aspect: description ? 'Description' : 'Name Field Label',
    row: description ? dash.description : dash.name,
    rowId: dash.id,
    title: description ? `Dashboard description: ${truncate(dash.description, 80)}` : `Dashboard title: ${dash.name}`,
    subtitle: 'Translation Workbench → Dashboard',
    notes,
  });
}

function componentResult(org, dash, c, part) {
  if (part === 'componentFooter') {
    return {
      key: `dashboardFooter:${c.id}`,
      source: SOURCE.NOT_TRANSLATABLE,
      confidence: 'confirmed',
      title: `Dashboard component footer: ${c.footer}`,
      subtitle: `In the dashboard ${dash.name}`,
      steps: [
        'Translation Workbench → Dashboard Component lists a component\'s title and subtitle, not its footer: the footer shows the same text in every language.',
        'To translate it, move the text to the subtitle: edit the dashboard → the component → Subtitle, then Translation Workbench → Dashboard Component → Aspect: Title.',
      ],
      url: null,
      copy: c.footer,
      notes: [],
    };
  }
  const subtitle = part === 'componentTitle';
  const row = subtitle ? c.title : c.header;
  return analyticsCard(org, {
    key: `dashboardComponent:${c.id}${subtitle ? ':title' : ''}`,
    component: 'Dashboard Component',
    aspect: subtitle ? 'Title' : 'Name Field Label',
    row,
    rowId: c.id,
    title: subtitle ? `Dashboard component subtitle: ${row}` : `Dashboard component title: ${row}`,
    subtitle: `In the dashboard ${dash.name}`,
  });
}

/**
 * The report or dashboard could not be read (no API access to it, a failed call): the page marker still says which
 * part it is, so the card names the Workbench page and aspect. The row is the clicked text in the org's default
 * language; in another language its master text is not known. Go to translation still finds a report's,
 * dashboard's or component's row by its Id.
 */
function unreadCard(org, { key, component, aspect, rowId, text, what, unread }) {
  const row = isDefaultLanguage(org) ? String(text || '').trim() || null : null;
  const r = analyticsCard(org, { key, component, aspect, row, rowId, title: what, subtitle: `Translation Workbench → ${component}` });
  if (!row) r.steps.push(`Find the row: its ${languageName(org.defaultLanguage)} text`);
  r.notes = [`The ${/^Dashboard/.test(component) ? 'dashboard' : 'report'} was not read${unread ? ` (${truncate(unread, 120)})` : ''}, so the row is named by the text you see.`, ...r.notes.filter((n) => !n.startsWith('Translation Workbench lists the row by'))];
  if (!row) r.notes[0] = `The ${/^Dashboard/.test(component) ? 'dashboard' : 'report'} was not read${unread ? ` (${truncate(unread, 120)})` : ''}: find the row by its ${languageName(org.defaultLanguage)} text.`;
  return r;
}

// Column keys Salesforce gives report parts when they are made (dev org): FORMULA1, CDF1, BucketField_….
const COLUMN_KINDS = [
  [/^FORMULA\d+$/, 'Report Custom Summary Formula', 'Name Field Label', 'Custom summary formula'],
  [/^CDF\d+$/, 'Report Row-Level Formula', null, 'Row-level formula'],
  [/^BucketField_/, 'Report Bucket Field', null, 'Bucket field'],
];

function unreadResult(org, a, text, unread) {
  const common = { text, unread };
  switch (a.part) {
    case 'reportName':
    case 'reportLink':
      return a.reportId ? unreadCard(org, { ...common, key: `report:${a.reportId}`, component: 'Report', aspect: 'Name Field Label', rowId: a.reportId, what: 'Report name', text: a.part === 'reportName' ? text : null }) : null;
    case 'reportDescription':
      return a.reportId ? unreadCard(org, { ...common, key: `report:${a.reportId}:description`, component: 'Report', aspect: 'Description', rowId: a.reportId, what: 'Report description' }) : null;
    case 'column': {
      const kind = COLUMN_KINDS.find(([re]) => re.test(a.column || ''));
      return kind ? unreadCard(org, { ...common, key: `column:${a.reportId}.${a.column}`, component: kind[1], aspect: kind[2], what: kind[3] }) : null;
    }
    case 'chart':
      return a.reportId ? unreadCard(org, { ...common, key: `reportChart:${a.reportId}`, component: 'Report Chart', what: 'Report chart title', text: a.chartTitle || text }) : null;
    case 'dashboardTitle':
    case 'dashboardLink':
      return a.dashboardId ? unreadCard(org, { ...common, key: `dashboard:${a.dashboardId}`, component: 'Dashboard', aspect: 'Name Field Label', rowId: a.dashboardId, what: 'Dashboard title' }) : null;
    case 'dashboardDescription':
      return a.dashboardId ? unreadCard(org, { ...common, key: `dashboard:${a.dashboardId}:description`, component: 'Dashboard', aspect: 'Description', rowId: a.dashboardId, what: 'Dashboard description' }) : null;
    case 'componentHeader':
    case 'componentTitle':
      return a.componentId ? unreadCard(org, { ...common, key: `dashboardComponent:${a.componentId}${a.part === 'componentTitle' ? ':title' : ''}`, component: 'Dashboard Component', aspect: a.part === 'componentTitle' ? 'Title' : 'Name Field Label', rowId: a.componentId, what: a.part === 'componentTitle' ? 'Dashboard component subtitle' : 'Dashboard component title' }) : null;
    default:
      return null;
  }
}

/** The New Report picker row: the report types whose label is the clicked text (custom: Workbench; standard: Salesforce's). */
function reportTypeRowResults(org, types) {
  if (types.length === 1) return [reportTypeResult(org, types[0])];
  // Same label: the row does not say which type it is (dev org: the picker rows carry no Id). Each is listed.
  const names = types.map((t) => `${t.master || t.label} (${t.custom ? 'custom' : 'standard'})`).join(', ');
  const note = `${types.length} report types are named "${types[0].label}": ${names}. The picker row does not show which one this is.`;
  return types.map((t) => ({ ...reportTypeResult(org, t, [note]), confidence: 'context' }));
}

function folderResult(folder) {
  if (!folder.custom) return salesforceTextResult('sfdctext:folder', 'confirmed', { subtitle: `Folder ${folder.name || ''}`.trim(), notes: ['A folder every org has (Public Reports, a private folder): Salesforce translates its name.'] });
  return {
    key: `folder:${folder.id}`,
    source: SOURCE.NOT_TRANSLATABLE,
    confidence: 'confirmed',
    title: `Folder name: ${folder.name}`,
    subtitle: 'A report or dashboard folder',
    steps: ['Translation Workbench does not list folder names: a folder shows the same name in every language.', 'To show it in another language, rename it with words every viewer reads.'],
    url: null,
    copy: folder.name,
    notes: [],
  };
}

/**
 * The card of the clicked report, dashboard or report type part (hints.analytics), from org.analytics:
 * { report, dashboard, reportType, reportTypes, folder, unread }. Returns true when it named the part; a field
 * column header or text the describe does not hold is left to the other lookups.
 */
function addAnalyticsResults(org, needle, text, hints, results, add) {
  const a = hints.analytics;
  if (!a?.part) return false;
  const { report: rep, dashboard: dash, reportType, reportTypes, folder, unread } = org.analytics || {};
  const put = (...rs) => {
    if (!rs.length || !rs[0]) return false;
    rs.forEach(add);
    demoteLabelsToPartial(results, ANALYTICS_WHY);
    return true;
  };
  // Read failed (or never ran): name the page and aspect from the page marker alone.
  const missing = (have) => !have && (unread || !org.analytics) ? put(unreadResult(org, a, text, unread)) : false;
  const component = dash?.components.find((c) => c.id === a.componentId) || null;
  switch (a.part) {
    case 'salesforce':
      return put(salesforceTextResult('sfdctext:analytics', 'confirmed', { subtitle: 'Buttons and menus of the report and dashboard pages, and the list menu of the Reports and Dashboards tabs (Public Reports, Private Reports, All Folders)' }));
    case 'reportName':
    case 'reportLink':
      if (!rep?.name) return missing(rep);
      // A link can show Salesforce's words around the name ("View Report (…)" under a dashboard component).
      return put(reportNameResult(org, rep, needle && a.part === 'reportLink' && needle !== normalize(rep.name) && needle.includes(normalize(rep.name)) ? [`The link shows the report name "${rep.name}" with Salesforce's words around it.`] : []));
    case 'reportDescription':
      if (!rep?.description) return missing(rep);
      return put(analyticsCard(org, { key: `report:${rep.id}:description`, component: 'Report', aspect: 'Description', row: rep.description, rowId: rep.id, title: `Report description: ${truncate(rep.description, 80)}`, subtitle: 'Translation Workbench → Report' }));
    case 'reportType':
      // The report was not read: the report types whose label ends the line.
      if (!reportType && reportTypes?.length) return put(...reportTypeRowResults(org, reportTypes).map((r) => ({ ...r, notes: [...r.notes, 'The words before the report type name ("Report:") are Salesforce text.'] })));
      if (!reportType) return false;
      return put(reportTypeResult(org, reportType, ['The words before the report type name ("Report:") are Salesforce text.']));
    case 'reportTypeRow':
      return reportTypes?.length ? put(...reportTypeRowResults(org, reportTypes)) : false;
    case 'column':
      if (!rep) return missing(rep);
      return put(reportColumnResult(org, rep, a.column));
    case 'metric': {
      const f = rep?.summaryFormulas.find((x) => normalize(x.label) === needle);
      return f ? put(summaryFormulaResult(org, rep, f)) : false;
    }
    case 'chart': {
      // A dashboard component's own chart (not its report's chart) has no title of its own: its title is the
      // component title above it.
      if (a.componentId && !rep) return false;
      if (!rep) return missing(rep);
      // The chart's own title (its h2), not its axis titles, values or legend.
      if (!rep.chartTitle || !a.chartTitle || normalize(a.chartTitle) !== needle) return false;
      const axes = a.canvas ? rep.chartGroupings.map((g) => rep.buckets.find((b) => b.key === g) && reportColumnResult(org, rep, g)).filter(Boolean) : [];
      return put(reportChartResult(org, rep, a.canvas), ...axes.map((r) => ({ ...r, confidence: 'context' })));
    }
    case 'dashboardTitle':
    case 'dashboardLink':
      return dash?.name ? put(dashboardResult(org, dash, 'Name Field Label')) : missing(dash);
    case 'dashboardDescription':
      return dash?.description ? put(dashboardResult(org, dash, 'Description')) : missing(dash);
    case 'componentHeader':
    case 'componentTitle':
    case 'componentFooter': {
      if (!dash) {
        if (a.part !== 'componentFooter') return missing(dash);
        return put(componentResult(org, { name: 'this dashboard' }, { id: a.componentId, footer: String(text || '').trim() }, a.part));
      }
      const has = component && (a.part === 'componentHeader' ? component.header : a.part === 'componentTitle' ? component.title : component.footer);
      return has ? put(componentResult(org, dash, component, a.part)) : false;
    }
    case 'folderLink':
      return folder ? put(folderResult(folder)) : false;
    default:
      return false;
  }
}

// ---------- org-wide search (#24) ----------

/** Cards of one kind shown at once; finalize keeps the rest behind "Show the other N" (issue #137). */
const MAX_ORG_WIDE = 5;

/**
 * Whether a lookup reads the org-wide data (sfApi orgIndex.js: every page layout, screen flow and button):
 * when nothing is confirmed, or for a page layout section header (its card names this page's object, and the
 * section can belong to another one: a Related Record component shows another object's layout).
 */
export function needsOrgWideSearch(located, text) {
  if (!normalize(text)) return false;
  if ((located?.areas || []).includes('layoutSection')) return true;
  // In-App Guidance prompt text is never a layout, button or flow text (#139).
  if ((located?.areas || []).includes('inAppGuidance')) return false;
  // A Timeline name or the line under it is never a layout, button or flow text (#31).
  if ((located?.areas || []).some((a) => a === 'timelineName' || a === 'timelineHeader')) return false;
  // Chat text is never a layout, button or flow text (#140).
  if ((located?.areas || []).some((a) => ['chatbot', 'messagingComponent', 'conversation'].includes(a))) return false;
  return !(located?.results || []).some((r) => r.confidence === 'confirmed');
}

function labelOfObject(org, describes, name) {
  return describes.find((d) => d.name === name)?.label || (org.objects || []).find((o) => o.name === name)?.label || name;
}

/** "A, B and 3 more" for a card subtitle. */
function shortList(items, n = 3) {
  return items.length <= n ? items.join(', ') : `${items.slice(0, n).join(', ')} and ${items.length - n} more`;
}

/**
 * Page layout sections, custom buttons, screen flow text and field set labels of the whole org that is the text
 * (org.orgIndex, master text; section and field set translations too). A section card for this page's object stays; one on another object replaces it.
 */
function addOrgWideResults(org, needle, text, describes, results, add, pageFlowName = null) {
  const idx = org.orgIndex;
  const objLabel = (o) => labelOfObject(org, describes, o);

  // Layout sections, grouped by object (each layout keeps its own copy of the name). Only the names an admin
  // typed: Translation Workbench → Layout Section does not list Salesforce's standard section names.
  const byObject = new Map();
  for (const l of idx.layouts || []) {
    const name = (l.sections || []).find((s) => normalize(s) === needle);
    if (!name) continue;
    if (!byObject.has(l.object)) byObject.set(l.object, { name, layouts: [] });
    byObject.get(l.object).layouts.push(l.layout);
  }
  // Viewing another language: a section's translation (background.js reads them when the text is no master name).
  for (const t of idx.sectionTranslations || []) {
    if (normalize(t.label) !== needle || (byObject.has(t.object) && !byObject.get(t.object).translated)) continue;
    if (!byObject.has(t.object)) byObject.set(t.object, { name: t.section, layouts: [], translated: t.label });
    const o = byObject.get(t.object);
    if (o.name === t.section && t.layout && !o.layouts.includes(t.layout)) o.layouts.push(t.layout);
  }
  const area = results.find((r) => r.key === 'area:layoutSection');
  const here = area?.goto?.object || null;
  // A Salesforce standard section name in this page's object's layouts (customLabel false): Salesforce text.
  const standardHere = !!area && !!here && !byObject.has(here) && (idx.layouts || []).some((l) => l.object === here && (l.standardSections || []).some((s) => normalize(s) === needle));
  if (standardHere) {
    results.splice(results.indexOf(area), 1);
    add(
      salesforceTextResult(`sfsection:${here}.${needle}`, area.confidence === 'confirmed' ? 'confirmed' : 'exact', {
        subtitle: `A standard section name in the ${objLabel(here)} page layouts`,
        steps: ['To show different text: in the page layout editor, rename the section. A renamed section is listed in Translation Workbench → Layout Section.'],
        notes: ['Translation Workbench → Layout Section lists only section names an admin typed.', 'Found by the org-wide search of page layouts.'],
      })
    );
  } else if (area && here && byObject.has(here)) {
    const { layouts } = byObject.get(here);
    area.notes = [`In the ${objLabel(here)} page layout${layouts.length === 1 ? '' : 's'}: ${shortList(layouts)}.`, ...(area.notes || [])];
  } else if (byObject.size) {
    // This page's object's layouts were read and lack the name: the section belongs to another object.
    // Not read (managed-package layouts, a failed call): keep this object's card next to the others.
    const replace = !area || !here || (idx.layouts || []).some((l) => l.object === here);
    // Pointed at a section header: with one object holding that name, that is its section.
    const single = replace && byObject.size === 1 && area?.confidence === 'confirmed';
    if (area && replace) results.splice(results.indexOf(area), 1);
    for (const [object, { name, layouts, translated }] of byObject) {
      add({
        group: 'page layout sections',
        key: `section:${object}.${name}`,
        confidence: single ? 'confirmed' : 'exact',
        title: `Page layout section: ${name}`,
        subtitle: layouts.length ? `In the ${objLabel(object)} page layout${layouts.length === 1 ? '' : 's'} ${shortList(layouts)}` : `In the ${objLabel(object)} page layouts`,
        ...workbench(org, { component: 'Layout Section', object, objectLabel: objLabel(object), row: name, ...(translated ? { rows: [name, translated] } : {}) }),
        notes: [
          ...(translated ? [`"${translated}" is the ${languageName(org.userLanguage)} translation of this section's master name "${name}".`] : []),
          ...(area && here && replace ? [`This section is not in the ${objLabel(here)} page layouts.`] : []),
          'Found by the org-wide search of page layouts.',
          ...(layouts.length > 1 ? ['Each layout has its own copy of the section name. Go to translation opens every layout and lists each copy.'] : []),
        ],
      });
    }
  }

  // Screen flows (TW → Flow): any flow text that is the text (a screen component's label or display text, help
  // text, an error message, a choice, a stage, a screen's own footer button label), or its translation in the
  // language viewed. Not when the flow on this page already explained it.
  if (!results.some((r) => r.key.startsWith('flow:') && ['confirmed', 'exact'].includes(r.confidence))) {
    const hits = (idx.flows || []).map((flow) => ({ flow, hit: flowTextHit(textsOf(flow), needle) })).filter((h) => h.hit?.exact);
    // The running flow's card: its screen text card, or (pointed at a footer button of a flow whose screens
    // were not read, e.g. a flow run at /flow/Name) the Salesforce text card. A flow text found here replaces
    // it, unless the text is one of Salesforce's own button names.
    const flowArea = results.find(
      (r) => r.key === 'area:flow' || (r.key === 'sfdctext:flowNavigation' && r.confidence === 'context' && !FLOW_NAV_DEFAULTS.has(needle))
    );
    for (const { flow, hit } of hits) {
      // Pointed at a running flow: with one flow holding the text, it is that one; with several, the one the
      // page names (its screens could not be read).
      const own = hits.length > 1 && flow.name === pageFlowName && hits.filter((h) => h.flow.name === pageFlowName).length === 1;
      const r = flowTextCard(org, flow, hit, text, '');
      r.confidence = flowArea && (hits.length === 1 || own) ? 'confirmed' : 'exact';
      r.notes.push('Found by the org-wide search of screen flows.');
      add({ ...r, group: 'screen flows' });
    }
    if (flowArea && hits.length && results.includes(flowArea)) results.splice(results.indexOf(flowArea), 1);
  }

  // The kinds Translate lists by object: a card for each one whose master text is the text, or a translation of it.
  // `translations(item, name)`: the texts shown for it in other languages; `name` has the package prefix.
  const addByObject = (group, items, { master = (x) => x.label, translations, of, card }) => {
    for (const item of items || []) {
      const name = item.namespace ? `${item.namespace}__${item.name}` : item.name;
      const own = normalize(master(item)) === needle;
      const tr = own ? null : translations(item, name).find((t) => normalize(t.text) === needle);
      if (!own && !tr) continue;
      const { key, title, subtitle, copy, notes = [], ...row } = card(item, name);
      add({
        group,
        key,
        confidence: 'exact',
        title,
        subtitle,
        ...workbench(org, { object: item.object, objectLabel: objLabel(item.object), ...row }),
        copy,
        notes: [
          ...(tr ? [`"${tr.text}" is the ${languageName(tr.language || org.userLanguage)} translation of this ${of} "${master(item)}".`] : []),
          ...notes,
          `Found by the org-wide search of ${group}.`,
        ],
      });
    }
  };
  const sameItem = (list, object, name, field = 'label') => (list || []).filter((t) => t.object === object && t.name === name).map((t) => ({ text: t[field], language: t.language }));

  // Custom buttons and links (TW → Button and Link Label lists them by object). Same key as the card the
  // page metadata gives (btn:Object.Name), so a button you pointed at keeps its confirmed card.
  // Classic home page custom links (issue #23) are buttons of the page CustomPageItem, which Translate names "Home".
  // Viewing another language, the Home tab shows a link's translation (idx.homeLinkTranslations: background.js reads them).
  const homeTranslations = (idx.homeLinkTranslations || []).map((t) => ({ ...t, object: HOME_PAGE_OBJECT }));
  addByObject('custom buttons and links', idx.buttons, {
    translations: (b) => (b.namespace ? [] : sameItem(homeTranslations, b.object, b.name)),
    of: "link's label",
    card: (b, name) => {
      const home = b.object === HOME_PAGE_OBJECT;
      return {
        key: `btn:${b.object}.${name}`,
        title: home ? `Home page custom link: ${b.label}` : `Custom button/link ${b.object}.${name}`,
        subtitle: home ? `A custom link on the Classic Home tab (${name})` : `A button or link on ${objLabel(b.object)}`,
        component: 'Button and Link Label',
        objectLabel: home ? 'Home' : objLabel(b.object),
        row: `${b.label} (${name})`,
        rows: [name, b.label],
        pkg: b.namespace,
        copy: name,
        notes: home ? ['Setup → Home → Custom Links holds this link. The Home tab shows it in a Links component of the home page layout.'] : [],
      };
    },
  });

  // Field sets (TW → Field Set lists them by object, one row per master label, issue #18). Viewing another
  // language, a page shows the label's translation (idx.fieldSetTranslations: background.js reads them).
  addByObject('field sets', idx.fieldSets, {
    translations: (f, name) => sameItem(idx.fieldSetTranslations, f.object, name),
    of: "field set's label",
    card: (f, name) => ({
      key: `fs:${f.object}.${name}`,
      title: `Field set: ${f.label}`,
      subtitle: `A field set on ${objLabel(f.object)} (${name})`,
      component: 'Field Set',
      row: f.label,
      rows: [f.label],
      pkg: f.namespace,
      copy: `${f.object}.${name}`,
      notes: ["A field set's label shows where a custom page or component puts it. Salesforce's own pages do not show it."],
    }),
  });

  // Apex sharing reasons (TW → Apex Sharing Reason lists them by object, one row per master label, issue #19). A
  // record's sharing details show the label in their Reason column; viewing another language, its translation
  // (idx.sharingReasonTranslations: background.js reads them). The file names a reason without "__c".
  addByObject('Apex sharing reasons', idx.sharingReasons, {
    translations: (x) => sameItem(idx.sharingReasonTranslations, x.object, x.name),
    of: "sharing reason's label",
    card: (x) => ({
      key: `sr:${x.object}.${x.name}`,
      title: `Apex sharing reason: ${x.label}`,
      subtitle: `A sharing reason on ${objLabel(x.object)} (${x.name}__c)`,
      component: 'Apex Sharing Reason',
      row: x.label,
      rows: [x.label],
      copy: `${x.object}.${x.name}__c`,
      notes: ["A record's sharing details show this label in the Reason column, for access that Apex code gave."],
    }),
  });

  // Workflow task subjects (TW → Workflow Task → the object → Aspect Subject, one row per task, issue #20). Each
  // task a workflow task creates gets its subject in the language of the user it is assigned to (dev org, Dec 2026:
  // a French admin's change gave a task assigned to an English user the master subject). Viewing another language,
  // the translations are searched too, in every active language (idx.workflowTaskTranslations, each with its
  // language: background.js reads them), the viewer's first.
  addByObject('workflow task subjects', idx.workflowTasks, {
    master: (w) => w.subject,
    translations: (w) => sameItem(idx.workflowTaskTranslations, w.object, w.name, 'subject').sort((a, b) => (b.language === org.userLanguage) - (a.language === org.userLanguage)),
    of: "workflow task's subject",
    card: (w) => ({
      key: `wft:${w.object}.${w.name}`,
      title: `Workflow task subject: ${w.subject}`,
      subtitle: `A workflow task on ${objLabel(w.object)} (${w.name})`,
      component: 'Workflow Task',
      aspect: 'Subject',
      row: w.subject,
      rows: [w.subject],
      copy: `${w.object}.${w.name}`,
      notes: ['Each task this workflow task creates gets this subject in the language of the user it is assigned to. Tasks created before a change keep the subject they were given.'],
    }),
  });
}

// Managed-package labels with the same words as a field or object are usually a coincidence
// (seen live: package labels "Workshop", "Phone", "Type"...). Rank them after non-label answers.
const MANAGED_EXACT_RANK = SOURCE_RANK[SOURCE.NOT_TRANSLATABLE] + 0.5;
// With a page-confirmed answer, show at most this many same-text managed labels; fold the rest.
const MAX_MANAGED_WITH_CONFIRMED = 2;

const isManagedLabel = (r) => r.source === SOURCE.CUSTOM_LABEL && !!r.pkg;
const sourceRank = (r) => (isManagedLabel(r) && r.confidence === 'exact' ? MANAGED_EXACT_RANK : SOURCE_RANK[r.source]);

function finalize(results, areas, pageObjects, orgWide = {}) {
  // One card per key, the best-ranked one (bug: Account "Phone" kept a 'partial' field card added
  // first and dropped it, losing the 'context' card for the clicked field).
  // 'partial' loses even to 'context' here, because partial cards are hidden when anything better exists.
  const KEEP_RANK = { confirmed: 0, exact: 1, context: 2, partial: 3 };
  const byKey = new Map();
  for (const r of results) {
    const prev = byKey.get(r.key);
    if (!prev || KEEP_RANK[r.confidence] < KEEP_RANK[prev.confidence]) byKey.set(r.key, r);
  }
  // A card of the page with the key of an org-wide match (the button pointed at) counts as one of that kind.
  for (const r of results) if (r.group) byKey.get(r.key).group = r.group;
  let unique = [...byKey.values()];
  // One "Salesforce text" card: a page-area card (sfdctext:feed...) adds nothing next to a specific
  // Salesforce text card that matched (R-05: Chatter "Post" also got a bare feed card).
  const isAreaText = (r) => r.source === SOURCE.SALESFORCE && r.key.startsWith('sfdctext:');
  const specific = unique.filter((r) => r.source === SOURCE.SALESFORCE && !isAreaText(r)).map((r) => r.confidence);
  if (specific.includes('confirmed')) unique = unique.filter((r) => !isAreaText(r));
  else if (specific.includes('exact')) unique = unique.filter((r) => !isAreaText(r) || r.confidence === 'confirmed');
  unique.forEach((r) => {
    r.source ||= SOURCE.WORKBENCH;
    if (r.packageNote) r.notes = [r.packageNote, ...(r.notes || [])];
    delete r.packageNote;
    r.linkText = pageLinkText(r);
  });
  unique.sort(
    (a, b) =>
      CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] ||
      sourceRank(a) - sourceRank(b) ||
      // Unmanaged labels before managed ones (bug: acme__Workshop sorted before the org's own Workshop label).
      Number(isManagedLabel(a)) - Number(isManagedLabel(b)) ||
      a.title.localeCompare(b.title)
  );
  let hiddenManaged = 0;
  const more = [];
  if (unique.some((r) => r.confidence === 'confirmed')) {
    let shown = 0;
    unique = unique.filter((r) => {
      if (!isManagedLabel(r) || r.confidence !== 'exact') return true;
      if (++shown <= MAX_MANAGED_WITH_CONFIRMED) return true;
      hiddenManaged++;
      more.push(r);
      return false;
    });
  }
  // Partial matches go behind "Show more" when a closer match exists.
  const hasBetter = unique.some((r) => r.confidence !== 'partial');
  const limit = hasBetter ? 0 : MAX_PARTIAL;
  let partialCount = 0;
  let droppedPartial = 0;
  unique = unique.filter((r) => {
    if (r.confidence !== 'partial') return true;
    if (++partialCount <= limit) return true;
    droppedPartial++;
    more.push(r);
    return false;
  });
  // Org-wide matches (#24): at most MAX_ORG_WIDE cards of one kind. The rest are kept with their count, for the
  // panel to show on request (issue #137). A confirmed one is kept first, then those on the page's objects.
  const onPage = (r) => Number(pageObjects.includes(r.goto?.object));
  const overflow = [];
  for (const [kind, cards] of groupBy(unique.filter((r) => r.group), 'group')) {
    const held = new Set([...cards].sort((a, b) => CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] || onPage(b) - onPage(a)).slice(MAX_ORG_WIDE));
    if (held.size) overflow.push({ kind, total: cards.length, cards: cards.filter((r) => held.has(r)) });
  }
  const heldBack = new Set(overflow.flatMap((k) => k.cards));
  unique = unique.filter((r) => !heldBack.has(r));
  unique.forEach((r) => delete r.group);
  heldBack.forEach((r) => delete r.group);
  // Org-wide sources searched (#24) are named as searched, and no longer as places to check.
  const wide = [orgWide.layouts && 'page layout sections', orgWide.buttons && 'custom buttons', orgWide.flows && 'screen flows', orgWide.fieldSets && 'field sets', orgWide.sharingReasons && 'Apex sharing reasons', orgWide.workflowTasks && 'workflow task subjects'].filter(Boolean);
  const places = [['Layout Section', 'layouts'], ['Flow', 'flows'], ['Lookup Filter'], ['Button and Link Label', 'buttons'], ['Field Set', 'fieldSets'], ['Apex Sharing Reason', 'sharingReasons'], ['Workflow Task', 'workflowTasks'], ['Report'], ['Dashboard']].filter(([, k]) => !orgWide[k]).map(([p]) => p);
  const notFoundHelp = unique.length
    ? null
    : [
        wide.length
          ? `Not found in custom labels, object/field names, picklists, record types, actions, apps, tabs, validation messages, path guidance, or the ${wide.length > 1 ? `${wide.slice(0, -1).join(', ')} and ${wide[wide.length - 1]}` : wide[0]} of the whole org.`
          : 'Not found in custom labels, object/field names, picklists, record types, actions, apps, tabs, validation messages, or path guidance.',
        `Other places to check in Translation Workbench: ${places.join(', ')}.`,
        'Text typed into custom components is not translatable until a developer moves it into a Custom Label.',
      ];
  return { results: unique, overflow, more, droppedPartial, hiddenManaged, notFoundHelp, areas: [...areas] };
}

// ---------- helpers ----------

function best(a, b) {
  if (a === 'exact' || b === 'exact') return 'exact';
  return a || b;
}

function isNoiseObject(name) {
  return /(History|Feed|Share|ChangeEvent|Tag|__hd|__e)$/.test(name) || /^(Aggregate|Apex|Auth|Flow[A-Z]|Setup)/.test(name);
}

function groupBy(arr, key) {
  const m = new Map();
  for (const x of arr) {
    if (!m.has(x[key])) m.set(x[key], []);
    m.get(x[key]).push(x);
  }
  return m;
}

function truncate(s, n) {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
