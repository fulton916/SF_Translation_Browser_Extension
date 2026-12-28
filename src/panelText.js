// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Words the panel (content.js) and the results tab of "Check this page" (checkTab.js, issue #116) share. Content
// script, loaded before content.js (a classic script there, no import/export); checkView.js and checkTab.js import
// it for its global.
globalThis.sftlPanelText = (() => {
  // Salesforce language codes (end-user + common platform languages).
  const LANGUAGES = [
    'ar', 'bg', 'zh_CN', 'zh_TW', 'hr', 'cs', 'da', 'nl_NL', 'en_US', 'en_GB', 'en_AU', 'en_CA', 'et', 'fi', 'fr', 'fr_BE', 'fr_CA',
    'de', 'de_AT', 'de_CH', 'el', 'iw', 'hi', 'hu', 'in', 'ga', 'it', 'ja', 'kk', 'ko', 'lv', 'lt', 'ms', 'no', 'pl', 'pt_BR',
    'pt_PT', 'ro', 'ru', 'sr', 'sk', 'sl', 'es', 'es_MX', 'sv', 'th', 'tr', 'uk', 'vi',
  ];
  const STATUS_TEXT = { admin: 'Admin work required', nomatch: 'No match found', error: 'Not checked', salesforce: 'Owned by Salesforce', ok: 'Found' };
  const KIND_TEXT = { button: 'Button', tab: 'Tab', 'picklist value': 'Picklist value', section: 'Section', header: 'Header', label: 'Label' };
  const NOT_ALL_READ = 'Not everything was read from the org. A text that is only in a part named below shows as "No match found".';
  const PAGE_CUT = 'This page is too large to read to its end. Texts further down are not listed.';
  const NO_ENTRY = 'No custom label, Rename Tabs, Workbench or Data Translation entry has this text.';

  // Kept by code: a report asks for the same few names once per row, and Intl is slow to set up.
  const names = new Map();
  function langName(code) {
    if (!names.has(code)) names.set(code, readName(code));
    return names.get(code);
  }

  function readName(code) {
    try {
      // "standard" shows "English (United States)" instead of "American English".
      return new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' }).of(code.replace('_', '-'));
    } catch {
      return code;
    }
  }

  /** A check row's status in words. A missing one says which translation it does not have. */
  const statusText = (row) => (row.status === 'missing' ? row.note : STATUS_TEXT[row.status] || row.status);

  /** The statuses some rows have, work first: [{ status, name, count }], for the panel's and the tab's filter. */
  const statusChoices = (rows, viewing) =>
    ['admin', 'missing', 'nomatch', 'error', 'ok', 'salesforce']
      .map((status) => ({ status, name: status === 'missing' ? `Not translated into ${langName(viewing)}` : STATUS_TEXT[status], count: rows.filter((r) => r.status === status).length }))
      .filter((s) => s.count);

  /** The "Translate into" choices as [text, code]: the org default first, then A to Z. `viewing` is added when given. */
  function languageOptions(orgDefault, viewing = null) {
    const rest = [...new Set([viewing, ...LANGUAGES])].filter((c) => c && c !== orgDefault).sort((a, b) => langName(a).localeCompare(langName(b)));
    return [...(orgDefault ? [[`${langName(orgDefault)} (org default)`, orgDefault]] : []), ...rest.map((c) => [`${langName(c)} (${c})`, c]), ['(choose on the page)', '']];
  }

  return { KIND_TEXT, NO_ENTRY, NOT_ALL_READ, PAGE_CUT, langName, statusText, statusChoices, languageOptions };
})();
