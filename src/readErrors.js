// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// Why a source could not be read, in plain words (issue #86): what the panel's and the report's "not searched",
// "not read" and "not checked" notes say after the colon. Pure, unit tested.

const needs = (permission) => `this needs the ${permission} permission.`;

export const READ_MESSAGES = {
  metadata: 'this needs the Modify Metadata Through Metadata API Functions permission (or Modify All Data).',
  setupOrFeature: 'this needs the View Setup and Configuration permission, or this org does not have the feature.',
  customizeOrFeature: 'this needs the Customize Application permission, or this org does not have the feature.',
  noAccess: 'your Salesforce user has no access to it.',
  notInOrg: 'your Salesforce user cannot see it, or this org does not have it.',
  unreachable: 'Salesforce could not be reached. Check your connection and try again in a minute.',
};

/**
 * The permission that shows an object to a query. Without it Salesforce answers "sObject type 'X' is not supported"
 * (INVALID_TYPE). Each was tested on the dev org (December 2026) by giving a Minimum Access user one permission at a
 * time: Modify Metadata does not show CustomField or WebLink, and Customize Application does not show CustomField.
 */
const OBJECT_PERMISSION = {
  CustomField: 'View All Data',
  WebLink: 'Customize Application',
};
const VIEW_SETUP = new Set([
  'CustomTab', 'CustomApplication', 'Layout', 'FieldSet', 'GlobalValueSet', 'QuickActionDefinition', 'ValidationRule', 'ExternalString', 'ExternalStringLocalization',
  'FlexiPage', 'LocalizedValue', 'StandardValueSet', 'WorkflowTask', 'RecordType', 'ProfileLayout',
  'PermissionSetAssignment', 'ObjectPermissions', 'FieldPermissions', 'PermissionSetTabSetting', 'Organization',
  // Read only after Prompt, which every user reads: the org has In-App Guidance (issue #139).
  'PromptVersion', 'PromptVersionLocalization',
]);
// Salesforce answers the same when the org does not have the feature, so the note names both causes.
const VIEW_SETUP_OR_FEATURE = new Set(['BotDefinition', 'BotVersion', 'ConversationDefinitionDialog', 'ForecastingColumnDefinition', 'TimelineObjectDefinition']);
// Product specification types, identity verification fields and explanation templates are not named above: View Setup
// does not show them, and the permission that does comes with a feature's license (Health Cloud org, Dec 2026).
const CUSTOMIZE_OR_FEATURE = new Set(['PipelineInspMetricConfig']);
// Columns hidden from a user who can read the rest of the object ("No such column 'X' on entity 'Y'", INVALID_FIELD).
// The paths are not read without theirs: a record type's path would look like the path of every record (issue #214).
const VIEW_SETUP_COLUMNS = new Set(['PathAssistant.RecordTypeId']);

/**
 * Salesforce refuses this user every Metadata API call: "INSUFFICIENT_ACCESS: use of the Metadata API requires a user
 * with the ModifyAllData or ModifyMetadata permissions".
 */
export const isMetadataRefusal = (e) => /ModifyMetadata/.test(e?.message || '');

/** The reason of a failed read as a sentence; an error that is not about access keeps its own message. */
export function plainReadError(e) {
  const message = String(e?.message || e);
  const code = e?.code || '';
  if (isMetadataRefusal(e)) return READ_MESSAGES.metadata;
  const object = /sObject type '(\w+)' is not supported/.exec(message)?.[1];
  if (object && OBJECT_PERMISSION[object]) return needs(OBJECT_PERMISSION[object]);
  if (object && VIEW_SETUP.has(object)) return needs('View Setup and Configuration');
  if (object && VIEW_SETUP_OR_FEATURE.has(object)) return READ_MESSAGES.setupOrFeature;
  if (object && CUSTOMIZE_OR_FEATURE.has(object)) return READ_MESSAGES.customizeOrFeature;
  const [, column, entity] = /No such column '(\w+)' on entity '(\w+)'/.exec(message) || [];
  if (VIEW_SETUP_COLUMNS.has(`${entity}.${column}`)) return needs('View Setup and Configuration');
  if (object || code === 'INVALID_TYPE') return READ_MESSAGES.notInOrg;
  if (/^INSUFFICIENT_ACCESS/.test(code) || /^INSUFFICIENT_ACCESS/.test(message)) return READ_MESSAGES.noAccess;
  // Chrome's words for a call that got no answer.
  if (message === 'Failed to fetch') return READ_MESSAGES.unreachable;
  return message;
}
