// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Can this user open the screen "Go to translation" goes to (issue #181)? Said on the card, before the click, with the
// access to ask an admin for. A content script loaded after panelText.js and before content.js (a classic script there,
// no import/export); checkTab.js and reportPage.js import it for its global. Pure, unit tested.
//
// Checked live (dev org, Dec 2026) as a French translator with View Setup and none of Customize Application, Manage
// Translation and Modify Metadata. French: the label's New and Edit pages, Rename Tabs and the Workbench all open for
// editing. German and English: the label's Edit page and Rename Tabs answer "Insufficient Privileges", the Rename Tabs
// list has no Edit links, and the Workbench opens but says "Contact your administrator for privileges to translate in
// this language". Translation.CanManage says the same per language.
//
// The other user types (issue #198, same org). No View Setup: Salesforce refuses every Setup page. Manage Translation alone:
// the label translations, Rename Tabs (the org default language too) and the Workbench open in every language, but a
// label's original text and the Override page are refused. Customize Application, which Salesforce gives only together
// with Manage Translation and View Setup, opens those two. App Manager needs Modify All Data as well. A record's
// Translations tab opens without View Setup; Salesforce saves only the languages the user translates. The bot builder
// (scratch org) needs View Setup to open, and Manage Translation to edit a translation: without it the cells are
// read-only, with Manage Bots too. A translator for one language was not tried there, so that user keeps the button.
globalThis.sftlGotoAccess = (() => {
  const { langName } = globalThis.sftlPanelText;
  const ASK = 'Ask your Salesforce admin';
  const SETUP_NEED = 'the View Setup and Configuration permission';
  const CUSTOMIZE_NEED = 'the Customize Application permission';
  const MANAGE_NEED = 'the Manage Translation permission';
  const APP_MANAGER_NEED = 'the Customize Application and Modify All Data permissions';

  const translatorNeed = (lang) => (lang ? `translator access for ${langName(lang)}` : 'translator access for your language');

  /** What to ask for, by the kind of screen. */
  function needFor(page, lang, orgDefault) {
    if (page === 'override') return CUSTOMIZE_NEED;
    if (page === 'botTranslations') return MANAGE_NEED;
    return page === 'rename' && lang && lang === orgDefault ? MANAGE_NEED : `${translatorNeed(lang)}, or ${MANAGE_NEED}`;
  }

  const blocked = (kind, text, need) => ({ kind, text: `${text} ${ASK} for ${need}.`, need });

  /**
   * Why this user cannot use the screen of `goto` in `lang`, or null when they can or when it is not known: only a
   * clear no takes the button away. `access` (sfApi.js loadUserAccess): { viewSetup, customize, manage, modifyAll, languages:
   * { code → can translate it } or null }, or null when it could not be read.
   * Returns { kind: 'setup' | 'language' | 'master' | 'override', text, need }.
   */
  function gotoBlock(goto, lang, orgDefault, access) {
    if (!goto || !access) return null;
    // A record's Translations tab is on the record page, not in Setup.
    if (access.viewSetup === false && goto.page !== 'dataTranslation') return blocked('setup', "Your user can't open Salesforce Setup, where this is translated.", SETUP_NEED);
    if (access.customize !== false) return null;
    // Not even Manage Translation opens these two. Override: in any language.
    if (goto.page === 'override') return blocked('override', "Your user can't change a package's translations.", CUSTOMIZE_NEED);
    if (goto.page === 'label' && lang && lang === goto.masterLanguage && !goto.namespace) {
      return blocked('master', "Your user can't change a custom label's original text.", CUSTOMIZE_NEED);
    }
    const to = lang || (goto.page === 'rename' ? orgDefault : null);
    if (access.manage !== false || !access.languages) return null;
    if (to ? access.languages[to] !== false : Object.values(access.languages).some(Boolean)) return null;
    const what = goto.page === 'rename' ? "can't rename tabs and labels in" : "can't translate into";
    return blocked('language', `Your user ${what} ${to ? langName(to) : 'any language'}.`, needFor(goto.page, to, orgDefault));
  }

  /** The same for a card's page link: every Setup page needs View Setup, and App Manager more. */
  function linkBlock(url, access) {
    if (!access || !/^\/lightning\/setup\//.test(url || '')) return null;
    if (/^\/lightning\/setup\/NavigationMenus\//.test(url) && (access.customize === false || access.modifyAll === false)) {
      return blocked('setup', "Your user can't open App Manager.", APP_MANAGER_NEED);
    }
    return access.viewSetup === false ? blocked('setup', "Your user can't open Salesforce Setup.", SETUP_NEED) : null;
  }

  /** The languages this user can translate, by name: shown with a language block. */
  const canTranslate = (access) =>
    Object.entries(access?.languages || {})
      .filter(([, can]) => can)
      .map(([code]) => langName(code))
      .sort((a, b) => a.localeCompare(b));

  /** The message to send to an admin. `item`: { text, where }. */
  const requestText = ({ text, where }, lang, block) =>
    [
      'Hi, I want to translate a text in Salesforce, but my user has no access to the screen for it.',
      ...(text ? [`Text: ${text}`] : []),
      `Where it is translated: ${where}`,
      ...(lang ? [`Language: ${langName(lang)} (${lang})`] : []),
      `What I need: ${block.need}.`,
    ].join('\n');

  /**
   * The toast on a screen Salesforce refused after all. `page`: the auto-fill's page, or 'override'; `said`: Salesforce's
   * own words.
   */
  function refusedText(page, lang, orgDefault, said) {
    const kind = /^rename/.test(page) ? 'rename' : page;
    return `Salesforce does not let your user translate this here${said ? `. It says: "${said.replace(/\.$/, '')}"` : ''}. ${ASK} for ${needFor(kind, lang, orgDefault)}.`;
  }

  return { gotoBlock, linkBlock, canTranslate, requestText, refusedText };
})();
