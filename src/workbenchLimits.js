// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The longest translation each kind of Translation Workbench text takes (issue #101). The panel's edit box
// (workbenchEdit.js → content.js), the report's Save (reportSave.js) and the save itself (sfApi.js) all read this
// one table. Pure, unit tested.
//
// Each limit is the smaller of two, both read on the dev org in Dec 2026:
// - Salesforce's own Translate page (Setup → Translate) caps its edit box per kind (its fieldMaxLength).
// - The Metadata API save (upsertMetadata): object translations (CustomObjectTranslation, and the Translations
//   record for tabs, apps and global actions) take up to 4000 characters of any kind, so a longer label than the
//   Translate page allows is stored as is. Flow texts are refused over 1000 characters ("All translation labels
//   must be under 1,000 characters"), and a flow's custom error message over 255.

/** kind → [limit, what the message calls it]. */
const KINDS = {
  fieldLabel: [40, 'Field label'],
  relationshipLabel: [80, 'Related list label'],
  fieldHelp: [510, 'Help text'],
  picklistValue: [255, 'Picklist value'],
  // The Translate page's Global Value Set box takes 40 (its "Value Label" column, dev org Dec 2026); a standard
  // value set's values are under Picklist Value, 255. GlobalValueSetTranslation itself stores 256 as is.
  globalValueSetValue: [40, 'Global value set value'],
  standardValueSetValue: [255, 'Picklist value'],
  recordType: [80, 'Record type'],
  layoutSection: [80, 'Layout section'],
  quickAction: [80, 'Action label'],
  globalQuickAction: [80, 'Action label'],
  webLink: [240, 'Button and link label'],
  // The Translate page's Field Set box takes 80 (its fieldMaxLength, dev org Dec 2026, issue #18).
  fieldSet: [80, 'Field set label'],
  // The Translate page's Apex Sharing Reason box takes 40 (its fieldMaxLength, dev org Dec 2026, issue #19). The
  // Metadata API stored 256 there without an error: the page's limit is kept, as for the other kinds.
  sharingReason: [40, 'Apex sharing reason label'],
  // The Translate page's Workflow Task Subject box takes 240 (its fieldMaxLength, dev org Dec 2026, issue #20).
  workflowTask: [240, 'Workflow task subject'],
  validationRule: [765, 'Validation error message'],
  // Bot dialog names and messages, messaging component names and constants (issue #16): the Translations record keeps
  // up to 3000 characters of each and refuses 3001 (scratch org, Dec 2026).
  botText: [3000, 'Bot text'],
  messagingComponent: [3000, 'Messaging component text'],
  lookupFilter: [255, 'Lookup filter message'],
  customTab: [40, 'Web tab label'],
  customApplication: [40, 'App label'],
  // Rename Tabs and Labels (issue #32): every name box on its pages takes 80 (maxlength, dev org Dec 2026).
  renamedObject: [80, 'Rename Tabs and Labels name'],
  renamedField: [80, 'Rename Tabs and Labels field name'],
};

/** Flow text: "<part>.<tag>" (sfApi.js flowTextEntry) → [limit, what the message calls it]. */
const FLOW_TEXTS = {
  'version.label': [255, 'Flow version name'],
  'screen.helpText': [1000, 'Flow screen help text'],
  'screen.pausedText': [1000, 'Flow paused message'],
  'screen.nextOrFinishButtonLabel': [1000, 'Flow button label'],
  'screen.backButtonLabel': [1000, 'Flow button label'],
  'screen.pauseButtonLabel': [1000, 'Flow button label'],
  'screenField.fieldText': [1000, 'Flow screen component label'],
  'screenField.helpText': [1000, 'Flow screen component help text'],
  'screenField.errorMessage': [1000, 'Flow screen component error message'],
  'choice.choiceText': [1000, 'Flow choice label'],
  'choice.promptText': [1000, 'Flow choice input label'],
  'choice.errorMessage': [1000, 'Flow choice error message'],
  'stage.label': [255, 'Flow stage label'],
  'customError.errorMessage': [255, 'Flow custom error message'],
};

/** Custom report type texts (issue #7): part → [limit, what the message calls it]. The Translate page's boxes
 * (fieldMaxLength, dev org Dec 2026): Custom Report Type 255 (Field Label) and 1000 (Description), Layout Section 80,
 * Column 40. */
const REPORT_TYPE_TEXTS = {
  label: [255, 'Report type name'],
  description: [1000, 'Report type description'],
  section: [80, 'Report type section name'],
  column: [40, 'Report type column name'],
};

/** In-App Guidance prompt texts (issue #9): tag → [limit, what the message calls it]. The Translate page's Prompt
 * Version boxes (fieldMaxLength, dev org Dec 2026), the same as PromptVersion's field lengths: Title and Header 36,
 * Action Button Label 25, Dismiss Button Label 15, Body 4000. */
const PROMPT_TEXTS = {
  title: [36, 'Prompt title'],
  header: [36, 'Prompt header'],
  body: [4000, 'Prompt body'],
  actionButtonLabel: [25, 'Prompt action button label'],
  dismissButtonLabel: [15, 'Prompt dismiss button label'],
};

/**
 * The limit of one Workbench save target (sfApi.js workbenchEntry): { max, message }, `message` naming the limit;
 * null for a target that is not one of the kinds above.
 */
export function workbenchLimit(target) {
  const t = target || {};
  const hit =
    t.kind === 'flowText'
      ? FLOW_TEXTS[`${t.part}.${t.tag}`]
      : t.kind === 'reportType'
        ? (Object.hasOwn(REPORT_TYPE_TEXTS, t.part || '') ? REPORT_TYPE_TEXTS[t.part] : null)
        : t.kind === 'prompt'
          ? (Object.hasOwn(PROMPT_TEXTS, t.tag || '') ? PROMPT_TEXTS[t.tag] : null)
          : Object.hasOwn(KINDS, t.kind || '') ? KINDS[t.kind] : null;
  if (!hit) return null;
  const [max, what] = hit;
  return { max, message: `${what} translations hold at most ${max} characters.` };
}
