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
globalThis.sftlGotoAccess = (() => {
  const { langName } = globalThis.sftlPanelText;
  const ASK = 'Ask your Salesforce admin';
  const SETUP_NEED = 'the View Setup and Configuration permission';
  const CUSTOMIZE_NEED = 'the Customize Application permission';

  const translatorNeed = (lang) => (lang ? `translator access for ${langName(lang)}` : 'translator access for your language');

  /** What to ask for, by the kind of screen. */
  function needFor(page, lang, orgDefault) {
    if (page === 'rename') return lang && lang === orgDefault ? CUSTOMIZE_NEED : `${translatorNeed(lang)}, or ${CUSTOMIZE_NEED}`;
    return `${translatorNeed(lang)}, or the Manage Translation permission`;
  }

  const blocked = (kind, text, need) => ({ kind, text: `${text} ${ASK} for ${need}.`, need });

  /**
   * Why this user cannot use the screen of `goto` in `lang`, or null when they can or when it is not known: only a
   * clear no takes the button away. `access` (sfApi.js loadUserAccess): { viewSetup, customize, manage, languages:
   * { code → can translate it } or null }, or null when it could not be read.
   * Returns { kind: 'setup' | 'language' | 'master', text, need }.
   */
  function gotoBlock(goto, lang, orgDefault, access) {
    // A record page, and the bot builder: other permissions decide those, and they were not checked.
    if (!goto || !access || goto.page === 'dataTranslation' || goto.page === 'botTranslations') return null;
    if (access.viewSetup === false) return blocked('setup', "Your user can't open Salesforce Setup, where this is translated.", SETUP_NEED);
    // An Override page's languages are its package's, so the language picked here does not decide it.
    if (goto.page === 'override' || access.customize !== false || access.manage !== false) return null;
    if (goto.page === 'label' && lang && lang === goto.masterLanguage && !goto.namespace) {
      return blocked('master', "Your user can't change a custom label's original text.", CUSTOMIZE_NEED);
    }
    const to = lang || (goto.page === 'rename' ? orgDefault : null);
    if (!access.languages) return null;
    if (to ? access.languages[to] !== false : Object.values(access.languages).some(Boolean)) return null;
    const what = goto.page === 'rename' ? "can't rename tabs and labels in" : "can't translate into";
    return blocked('language', `Your user ${what} ${to ? langName(to) : 'any language'}.`, needFor(goto.page, to, orgDefault));
  }

  /** The same for a card's page link: every Setup page needs View Setup. */
  const linkBlock = (url, access) => (access?.viewSetup === false && /^\/lightning\/setup\//.test(url || '') ? blocked('setup', "Your user can't open Salesforce Setup.", SETUP_NEED) : null);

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
   * own words. Overrides, bots and record data: which permission decides them was not checked, so none is named.
   */
  function refusedText(page, lang, orgDefault, said) {
    const kind = /^rename/.test(page) ? 'rename' : page;
    return `Salesforce does not let your user translate this here${said ? `. It says: "${said.replace(/\.$/, '')}"` : ''}. ${ASK} for ${/^(override|botTranslations|dataTranslation)$/.test(page) ? 'access to this screen' : needFor(kind, lang, orgDefault)}.`;
  }

  return { gotoBlock, linkBlock, canTranslate, requestText, refusedText };
})();
