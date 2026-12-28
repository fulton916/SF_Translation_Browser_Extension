// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Runs in every Salesforce frame. Two jobs:
// 1. Remember what was right-clicked and collect Lightning metadata from it.
// 2. In the top frame, render the results panel.
(() => {
  // Guard against double injection. After an extension reload the old copy is
  // disconnected (chrome.runtime.id is gone), so a fresh copy must take over.
  if (window.__sftlAlive?.()) return;
  window.__sftlAlive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  };

  // ---------- test log (stored by the background; viewer: toolbar icon or panel link) ----------
  function logEvent(level, where, message, details, stack) {
    try {
      if (!window.__sftlAlive()) return;
      chrome.runtime.sendMessage({ type: 'sftl:log', level, where, message, details, stack }, () => void chrome.runtime.lastError);
    } catch {}
  }
  window.addEventListener('error', (e) => {
    if (String(e.filename || '').startsWith('chrome-extension://')) logEvent('error', 'content-script', e.message, { file: e.filename, line: e.lineno }, e.error?.stack);
  });

  const HINT_ATTRS = ['data-target-selection-name', 'field-name', 'data-field-api-name', 'data-api-name', 'object-api-name', 'data-id'];
  const { KIND_TEXT, NO_ENTRY, NOT_ALL_READ, PAGE_CUT, langName, statusText, statusChoices, languageOptions } = globalThis.sftlPanelText; // src/panelText.js
  const { gotoBlock, linkBlock, canTranslate, requestText, refusedText } = globalThis.sftlGotoAccess; // src/gotoAccess.js
  let lastTarget = null;
  let lastRequest = null;

  // Experience Cloud site pages (issue #84). The panel works there with the admin's session of the org, which the
  // site's own scripts do not have: they must not read the panel (closed shadow root) or start a lookup themselves.
  const ON_SITE = location.hostname.endsWith('.my.site.com');
  const ORG_ORIGIN = location.origin.replace(/\.my\.site\.com$/, '.my.salesforce.com'); // as orgOrigin in hosts.js
  let sitesOff = false; // the admin took the site permission away while this page was open

  document.addEventListener(
    'contextmenu',
    (e) => {
      const path = e.composedPath().filter((n) => n instanceof Element);
      lastTarget = { path, at: Date.now() };
    },
    true
  );

  // Keyboard shortcut Alt+Shift+T: same lookup as the right-click menu, for the element under the mouse
  // (or the highlighted text). A page listener, not chrome.commands, so automated key presses reach it too.
  // pointermove too: Chrome sends no mousemove over disabled buttons (C-02: calendar "Today").
  let pointerPath = null;
  let pointerXY = null;
  const onPointer = (e) => {
    pointerPath = e.composedPath();
    pointerXY = [e.clientX, e.clientY];
  };
  document.addEventListener('mousemove', onPointer, { capture: true, passive: true });
  document.addEventListener('pointermove', onPointer, { capture: true, passive: true });
  // A frame forgets its focused element when the focus moves to the panel in the top page (seen live: a Setup
  // page's frame). Focusing the frame again, as closing the panel does, puts it back (issue #136). A click forgets it.
  let cameFrom = null;
  if (window.top !== window) {
    window.addEventListener(
      'focus',
      (e) => {
        if (e.target !== window) return;
        const back = cameFrom;
        cameFrom = null;
        if (back?.isConnected && document.activeElement === document.body) back.focus({ preventScroll: true });
      },
      true
    );
    document.addEventListener('pointerdown', () => (cameFrom = null), true);
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (!(e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyT') || !window.__sftlAlive()) return;
      if (sitesOff || (ON_SITE && !e.isTrusted)) return;
      e.preventDefault();
      e.stopPropagation();
      // Highlighted text: its own element; else the element under the pointer (src/pointerTarget.js).
      let path = (pointerPath || []).filter((n) => n instanceof Element);
      try {
        path = globalThis.sftlPointer?.shortcutPath({ doc: document, selection: window.getSelection(), pointerPath, pointerXY }) || path;
      } catch (err) {
        logEvent('warn', 'shortcut', 'Could not read the element under the pointer', { error: String(err) });
      }
      // Pointing at this extension's own panel: nothing to look up.
      if (globalThis.sftlPointer?.insideId(path, 'sftl-panel-host')) return;
      lastTarget = { path, at: Date.now() };
      cameFrom = focusedDeep();
      const selectionText = String(window.getSelection() || '').trim();
      chrome.runtime.sendMessage({ type: 'sftl:shortcut', selectionText }, () => void chrome.runtime.lastError);
    },
    true
  );

  // "Check this page" (issue #82): this frame's texts (src/pageTexts.js), each with the hints a right-click on
  // it gives. background.js runs this in every frame with chrome.scripting.executeScript.
  window.__sftlCollectPage = () => {
    let failed = 0;
    const found = globalThis.sftlPageTexts?.collect(document) || [];
    const texts = found.map(({ text, kind, field, el }) => {
      let hints = {};
      try {
        hints = describeTarget(globalThis.sftlPointer.composedAncestors(el)).hints;
      } catch {
        failed++;
      }
      return { text, kind, field, hints };
    });
    if (failed) logEvent('warn', 'check-page', `Could not read where ${failed} text(s) are on the page`, { page: location.pathname });
    return { url: location.href, texts, cut: !!found.cut };
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'sftl:getTarget') {
      sendResponse(describeTarget());
    } else if (msg?.type === 'sftl:showPanel') {
      // A lookup can end after the sites were turned off, or after its panel was closed.
      if (window.top === window && !sitesOff && !isClosedLookup(msg.payload)) renderPanel(msg.payload);
      sendResponse({ ok: true });
    } else if (msg?.type === 'sftl:notice') {
      toast(msg.text, true, false);
      sendResponse({ ok: true });
    } else if (msg?.type === 'sftl:sites' && ON_SITE) {
      sitesOff = !msg.on;
      if (sitesOff && host) dropPanel();
    }
  });

  // ---------- target capture ----------

  // path: the element and its ancestors, nearest first (the last right-click or shortcut when not given).
  function describeTarget(path = lastTarget && Date.now() - lastTarget.at < 60000 ? lastTarget.path : []) {
    // componentIds: Lightning App Builder component ids (e.g. flexipage_fieldSection6), nearest first.
    // flexipage: the record page's generated tag, which carries its developer name.
    // tabRole: 'tab' when the click was on a tab's label, 'tabpanel' when inside its content.
    // auraClasses: data-aura-class values on the path, e.g. runtime_sales_pathassistantPathAssistantInfo
    // (Path "Guidance for Success" is plain Aura divs, so tag names alone do not show it).
    // fieldPart: 'label' or 'value' of a record field (classes checked live on an Account, Nov 2026:
    // span.test-id__field-label / span.test-id__field-value.slds-form-element__static), or 'error' on its
    // error message.
    // helpIcon: pointed at a field's (i) icon (lightning-helptext). helpLabel: the label of that field.
    // listHeader: true on a related list's title bar (h2.slds-card__header-title), false inside its rows.
    // recordTitle: the record name in the highlights panel (lightning-formatted-text slot="primaryField").
    const hints = {
      selectionNames: [], objectApiNames: [], tags: [], auraCustom: [], auraClasses: [], attrs: {}, componentIds: [], flexipage: null, tabRole: null,
      fieldPart: null, helpIcon: false, helpLabel: null, listHeader: null, recordTitle: false, sfComponents: [], highlightsLabel: null, relatedListApi: null,
      errorPopover: null, calendarId: null, utilityPanelComponent: null,
    };
    // siteLang: the language a site page is shown in; it can differ from the admin's own (issue #94).
    if (ON_SITE) hints.siteLang = document.documentElement.lang || null;
    // calendarId: the Id of the Calendar page list entry (input#calendarToggle-<Id>:… in li[calendarListItem], dev
    // org checked live); My Events is 03A0000000000000001 (19 characters, no record Id) in every language.
    // utilityPanelComponent: the component inside an open utility panel (div[oneUtilityBarPanel] is outside the
    // item's own component), e.g. runtime_sales_todo_listUnifiedToDoListAuraWrapper.
    // errorPopover: inside the error popup a failed save shows ("We hit a snag."): 'header' on its heading,
    // 'body' on its list of fields and messages. LWC: section.slds-popover.slds-popover_error with
    // header.slds-popover__header (tag records-record-edit-error); Aura: div.forcePageError with div.genericNotification.
    let popoverHeaderSeen = false;
    let inField = false;
    let headerSeen = false;
    let titleSeen = false;
    let valueSeen = false;
    let errorEl = null;
    // A field's error message (dev org: a validation rule's message under the field in the edit form). It sits
    // inside the field's RecordField element, so it is neither the field's label nor its value. LWC inputs:
    // div.slds-form-element__help[role=alert] in a .slds-has-error element; Aura inputs: ul.uiInputDefaultError.
    const hasError = path.some((p) => /\b(slds-has-error|has-error)\b/.test(typeof p.className === 'string' ? p.className : ''));
    for (const el of path.slice(0, 60)) {
      const tag = el.tagName.toLowerCase();
      hints.tags.push(tag);
      const cls = typeof el.className === 'string' ? el.className : '';
      if (!inField && !hints.fieldPart) {
        const help = /\b(slds-form-element__help|form-element__help)\b/.test(cls) && (el.getAttribute('role') === 'alert' || hasError);
        if (help || /\buiInputDefaultError\b/.test(cls)) {
          hints.fieldPart = 'error';
          errorEl = el;
        } else if (/\btest-id__field-label\b|\bslds-form-element__label\b/.test(cls)) hints.fieldPart = 'label';
        else if (/\btest-id__field-value\b|\bslds-form-element__static\b|\bslds-form-element__control\b/.test(cls)) hints.fieldPart = 'value';
      }
      // Highlights panel (compact layout) field, seen live (Nov 2026): records-highlights-details-item
      // (shadow) > div > p.slds-text-title (label) + p.fieldComponent > slot (value). No RecordField name here,
      // so keep the item's label text too: locator.js finds the field by it.
      if (/\bslds-text-title\b/.test(cls)) titleSeen = true;
      if (/\bfieldComponent\b/.test(cls)) valueSeen = true;
      if (tag === 'records-highlights-details-item' && !hints.highlightsLabel) {
        const t = (el.shadowRoot || el).querySelector?.('.slds-text-title');
        hints.highlightsLabel = (t?.getAttribute('title') || t?.innerText || '').trim().slice(0, 200) || null;
        if (!hints.fieldPart) hints.fieldPart = titleSeen ? 'label' : valueSeen ? 'value' : null;
      }
      if (/\b(slds-popover__header|genericNotification)\b/.test(cls)) popoverHeaderSeen = true;
      if (!hints.errorPopover && (/\b(slds-popover_error|forcePageError)\b/.test(cls) || tag === 'records-record-edit-error')) {
        hints.errorPopover = popoverHeaderSeen ? 'header' : 'body';
      }
      if (tag === 'lightning-helptext') hints.helpIcon = true;
      if (tag === 'h2' || /\bslds-card__header\b|\bslds-card__header-title\b/.test(cls)) headerSeen = true;
      if (hints.listHeader === null && /^(lst-related-list|force-related-list|lst-dynamic-related-list)/.test(tag)) hints.listHeader = headerSeen;
      // A related list title links to its list view (dev org, Account page Related Lists component:
      // a.slds-card__header-link href=".../related/SFTL_Widgets__r/view"): the relationship it shows.
      if (!hints.relatedListApi && tag === 'a') hints.relatedListApi = /\/related\/([A-Za-z0-9_]+)\/view\b/.exec(el.getAttribute('href') || '')?.[1] || null;
      if (el.getAttribute('slot') === 'primaryField' && path.some((p) => p.tagName === 'RECORDS-HIGHLIGHTS2')) hints.recordTitle = true;
      if (!hints.flexipage && tag.startsWith('forcegenerated-flexipage_')) hints.flexipage = tag.slice(0, 200);
      const role = el.getAttribute('role');
      if (!hints.tabRole && (role === 'tab' || role === 'tabpanel')) hints.tabRole = role;
      const tsn = el.getAttribute('data-target-selection-name');
      if (tsn?.startsWith('sfdc:RecordField.')) inField = true;
      // A record form's field on a site page (issue #94): the name markSiteFields (sitePage.js) wrote on it.
      const siteField = ON_SITE ? /^[A-Za-z]\w*\.[A-Za-z]\w*$/.exec(el.getAttribute('data-sftl-field') || '')?.[0] : null;
      if (siteField && !inField) {
        inField = true;
        hints.selectionNames.push(`sfdc:RecordField.${siteField}`);
      }
      // Lightning App Builder component ids, as in the page metadata: flexipage_fieldSection6,
      // flexipage_tab2Tab (tab flexipage_tab2), lst_dynamicRelatedList16, force_relatedListSingleContainer15.
      // A page deployed from metadata can use any identifier (dev org: sftl_tab_greetingTab, sftl_tabset), so
      // every identifier-shaped name is kept; sfdc:… names and FeedItem.… tabs are not identifiers.
      if (tsn && /^[A-Za-z][A-Za-z0-9_]*$/.test(tsn) && hints.componentIds.length < 10) hints.componentIds.push(tsn.slice(0, 100));
      // Salesforce's own record page components (seen live): runtime_sales_activities_activityPanel,
      // runtime_sales_merge_mergeCandidatesPreviewCard2 (duplicates), forceChatter_recordFeedContainer.
      if (tsn && /^(runtime_|forceChatter_)/.test(tsn) && hints.sfComponents.length < 10) hints.sfComponents.push(tsn.slice(0, 100));
      const aura = el.getAttribute('data-aura-class');
      if (!hints.calendarId && /\bcalendarListItem\b/.test(aura || '')) {
        hints.calendarId = /^calendarToggle-([A-Za-z0-9]+)/.exec(el.querySelector('input[id^="calendarToggle-"]')?.id || '')?.[1] || null;
      }
      if (!hints.utilityPanelComponent && /\boneUtilityBarPanel\b/.test(aura || '')) {
        hints.utilityPanelComponent = el.querySelector('[data-aura-class^="runtime_"]')?.getAttribute('data-aura-class')?.split(/\s+/)[0].slice(0, 100) || null;
      }
      if (aura && /^c[A-Z]/.test(aura)) hints.auraCustom.push(aura);
      if (aura && hints.auraClasses.length < 20) hints.auraClasses.push(aura.split(/\s+/)[0].slice(0, 100));
      for (const a of HINT_ATTRS) {
        const v = el.getAttribute(a);
        if (!v) continue;
        if (a === 'data-target-selection-name' && v.startsWith('sfdc:')) hints.selectionNames.push(v);
        // Publisher tabs carry no sfdc: prefix (R-21: "Post" is FeedItem.TextPostTab): the feed action.
        const feedTab = a === 'data-target-selection-name' && /^FeedItem\.(\w+?)Tab$/.exec(v);
        if (feedTab) hints.selectionNames.push(`sfdc:QuickAction.FeedItem.${feedTab[1]}`);
        if (a === 'object-api-name') hints.objectApiNames.push(v);
        if (!(a in hints.attrs)) hints.attrs[a] = v.slice(0, 200);
      }
    }
    // Inside a related list's rows ("Stage:" on an Opportunities tile), or on its title bar beside the title (the
    // h2 holds the link, issue #2): the title link is not on the path, so the list's own element is searched for
    // it (#98). The page metadata of the standard Related Lists component does not name its lists.
    if (hints.listHeader !== null && !hints.relatedListApi) hints.relatedListApi = globalThis.sftlPointer?.relatedListApiNear?.(path) || null;
    hints.selectionNames = [...new Set(hints.selectionNames)];
    hints.tags = [...new Set(hints.tags)];
    hints.auraClasses = [...new Set(hints.auraClasses)];
    hints.dialogTitle = dialogTitle(path);
    Object.assign(hints, promptHints(path));
    Object.assign(hints, chatHints(path));
    hints.analytics = analyticsTarget(path);
    // On a field's error message: its text, not a nearby label (dev org: hovering the message gave "Paint Color").
    // Its first line is the field label for screen readers (an assistive span): skipped.
    let text = (errorEl && visibleText(errorEl).split('\n')[0].trim()) || elementText(path);
    // A chart has no text under the pointer (it is drawn): the lookup is about the chart, named by its title.
    if (hints.analytics?.canvas && hints.analytics.chartTitle) text = hints.analytics.chartTitle;
    // The bot builder's Step Properties shows a message in a textarea: its text is the value, not page text
    // (the lookup read the field name "*Message" above it).
    const box = path[0];
    if (hints.chat === 'bot' && hints.chatPart === 'message' && box?.tagName === 'TEXTAREA' && box.value.trim()) text = box.value.trim().slice(0, 1000);
    // The (i) icon's own text is the assistive "Help <label>", worded in the language you view ("Aide sur
    // <label>" in French). Send the help text itself and the field label instead (helpIconTexts).
    if (hints.helpIcon) {
      const icon = helpIconTexts(path);
      text = icon.help || icon.label || text;
      hints.helpLabel = icon.label || null;
      hints.fieldPart = null;
    }
    return { text, hints, url: location.href };
  }

  // A field's (i) help icon: the help text and the field label, from the markup, in any language. Dev org,
  // French, checked live (Nov 2026): lightning-helptext[aria-label="Aide sur Couleur de peinture"] > (shadow)
  // lightning-button-icon > (shadow) button[aria-description=<help text>] > span.slds-assistive-text; the label
  // is span.test-id__field-label in the same field (div[data-target-selection-name=sfdc:RecordField.…]).
  function helpIconTexts(path) {
    const at = path.findIndex((el) => el.tagName === 'LIGHTNING-HELPTEXT');
    if (at < 0) return {};
    const within = (el) => [el, el?.shadowRoot].filter(Boolean);
    const pick = (el, sel) => within(el).map((r) => r.querySelector?.(sel)).find(Boolean) || null;
    const pickAll = (el, sel) => within(el).flatMap((r) => [...(r.querySelectorAll?.(sel) || [])]);
    const icon = path[at];
    const button = path.slice(0, at).find((el) => el.tagName === 'BUTTON') || pick(pick(icon, 'lightning-button-icon'), 'button') || pick(icon, 'button');
    let help = (button?.getAttribute('aria-description') || '').trim();
    // Older markup: the tooltip the button points at with aria-describedby.
    const tipId = !help && button?.getAttribute('aria-describedby');
    if (tipId) help = (button.getRootNode?.().getElementById?.(tipId) || document.getElementById(tipId))?.innerText?.trim() || '';
    let label = '';
    // The nearest ancestor that holds exactly one label. One holding several is a section of fields: stop there.
    for (const el of path.slice(at + 1, at + 8)) {
      const own = pickAll(el, '.test-id__field-label');
      const ls = own.length ? own : pickAll(el, '.slds-form-element__label');
      if (ls.length > 1) break;
      if (ls.length) label = visibleText(ls[0]).split('\n')[0].replace(/^\*\s*/, '').trim();
      if (label || el.getAttribute('data-target-selection-name')?.startsWith('sfdc:RecordField.')) break;
    }
    return { help: help.slice(0, 1000), label: label.slice(0, 200) };
  }

  // Reports and dashboards (#138): which part was clicked, by page marker, so it works in every language.
  // Dev org, checked live in French (Dec 2026):
  // - report page: frame /reports/lightningReportApp.app?reportId=00O…; header div.report-header holds the name
  //   (h1 > span.slds-page-header__title), the report type line (h1 > span, "Report: Opportunities") and the
  //   description (p.slds-page-header__meta-text); a column header is th[scope=col][data-column-name=KEY] (KEY: a
  //   bucket field's developer name, FORMULA1 for a custom summary formula, or a field column like AMOUNT); the
  //   summary strip is div.metricsTitle; a chart is div.salesforce-chart with its title in h2[id$=_title].
  // - report type picker (New Report): div.report-type-picker; a report type is the rowheader cell of tr.datarow.
  // - dashboard: frame /desktopDashboards/dashboardApp.app?dashboardId=01Z…; div.dashboardHeader (title
  //   span.slds-page-header__title, description p.slds-page-header__info); each component is
  //   article[data-component-id=01a…] with div.gridHeader (title), div.gridTitle (subtitle) and span.footer.
  // - a link to a report, dashboard or folder (Reports tab lists, a dashboard component's report link): its Id.
  // Returns { part, reportId, dashboardId, componentId, folderId, column, chartTitle, canvas } or null.
  function analyticsTarget(path) {
    const near = path.slice(0, 40);
    const classOf = (el) => (typeof el.className === 'string' ? el.className.split(/\s+/) : []);
    const first = (c) => near.find((el) => classOf(el).includes(c)) || null;
    const idOf = (v) => (/^[a-zA-Z0-9]{15,18}$/.test(v || '') ? v : null);
    const param = (name) => idOf(new URLSearchParams(location.search).get(name));
    const onButton = near.slice(0, 8).some((el) => el.tagName === 'BUTTON');
    // Reports tab lists link to /lightning/r/sObject/<Id>/view (dev org): the Id prefix says what it is.
    for (const el of near.slice(0, 8)) {
      if (el.tagName !== 'A') continue;
      const id = /\/lightning\/r\/(?:Report|Dashboard|Folder|sObject)\/([a-zA-Z0-9]{15,18})\//.exec(el.getAttribute('href') || '')?.[1] || idOf(el.getAttribute('data-id'));
      if (/^00O/.test(id || '')) return { part: 'reportLink', reportId: id };
      if (/^01Z/.test(id || '')) return { part: 'dashboardLink', dashboardId: id };
      if (/^00l/.test(id || '')) return { part: 'folderLink', folderId: id };
    }
    // The Reports and Dashboards tabs' left menu (Recent, Private Reports, Public Reports, All Folders…): Salesforce's
    // words for its own lists and the folders every org has (dev org: nav.slds-nav-vertical, links to javascript:void(0)).
    if (/^\/lightning\/o\/(Report|Dashboard)\/home/.test(location.pathname) && near.some((el) => el.tagName === 'NAV' && classOf(el).includes('slds-nav-vertical'))) return { part: 'salesforce' };
    if (location.pathname === '/reports/lightningReportApp.app') {
      const reportId = param('reportId') || idOf(/^report-(.+)$/.exec(document.querySelector('div.reportBuilder[id^="report-"]')?.id || '')?.[1]);
      if (first('report-type-picker')) {
        const cell = near.find((el) => el.tagName === 'TD' && el.getAttribute('role') === 'rowheader' && el.closest('tr.datarow'));
        return { part: cell && !onButton ? 'reportTypeRow' : 'salesforce' };
      }
      if (first('report-header')) {
        if (onButton) return { part: 'salesforce', reportId };
        if (first('slds-page-header__title')) return { part: 'reportName', reportId };
        if (first('slds-page-header__meta-text')) return { part: 'reportDescription', reportId };
        if (near.some((el) => el.tagName === 'H1')) return { part: 'reportType', reportId };
        return null;
      }
      const th = near.find((el) => el.tagName === 'TH' && el.getAttribute('scope') === 'col' && el.hasAttribute('data-column-name'));
      if (th && !onButton) return { part: 'column', reportId, column: th.getAttribute('data-column-name').slice(0, 200) };
      if (first('metricsTitle')) return { part: 'metric', reportId };
      const chart = first('salesforce-chart');
      if (chart) return chartTarget(chart, { reportId });
      return null;
    }
    if (location.pathname === '/desktopDashboards/dashboardApp.app') {
      const dashboardId = param('dashboardId');
      if (first('dashboardHeader')) {
        if (onButton) return { part: 'salesforce', dashboardId };
        if (first('slds-page-header__title')) return { part: 'dashboardTitle', dashboardId };
        if (first('slds-page-header__info')) return { part: 'dashboardDescription', dashboardId };
        return null;
      }
      const card = near.find((el) => el.tagName === 'ARTICLE' && el.hasAttribute('data-component-id'));
      if (!card) return null;
      const componentId = idOf(card.getAttribute('data-component-id'));
      const part = onButton ? 'salesforce' : first('gridHeader') ? 'componentHeader' : first('gridTitle') ? 'componentTitle' : first('footer') ? 'componentFooter' : null;
      if (part) return { part, dashboardId, componentId };
      const chart = first('salesforce-chart');
      if (chart) return chartTarget(chart, { dashboardId, componentId });
      return null;
    }
    return null;

    // A chart is drawn on a canvas (dev org: an empty div over canvas.chart): its title, axis titles and values are
    // no elements of their own. Its title is the chart's h2[id$=_title] (for screen readers).
    function chartTarget(chart, ids) {
      const chartTitle = (chart.querySelector('h2[id$="_title"]')?.textContent || '').trim().slice(0, 300) || null;
      return { part: 'chart', ...ids, chartTitle, canvas: !(path[0]?.textContent || '').trim() };
    }
  }

  // The title of the dialog the element is in ("Add Opportunity Team Members", "New Demo Part"): it names
  // the object. A picklist's options open in a popup outside the dialog (a[role=option] <
  // div[data-aura-class=uiPopupTarget]), so for a popup the open dialog on top is used. The error popup of a failed
  // save is a role=dialog of its own, outside the form (dev org: div.forceFormPageError.slds-popover_error in
  // div.uiContainerManager), and its heading names no object: the form on top is used too (#83).
  function dialogTitle(path) {
    const titleOf = (d) => (d?.querySelector?.('h1, h2')?.innerText || '').trim().slice(0, 200) || null;
    const inPath = path.find((el) => el.getAttribute('role') === 'dialog');
    const isErrorPopup = (d) => /\b(slds-popover_error|forcePageError|forceFormPageError)\b/.test(typeof d.className === 'string' ? d.className : '');
    if (inPath && !isErrorPopup(inPath)) return titleOf(inPath);
    const inPopup = path.some((el) => el.getAttribute('role') === 'listbox' || /\buiPopupTarget\b/.test(el.getAttribute('data-aura-class') || ''));
    if (!inPopup && !inPath) return null;
    const open = [...document.querySelectorAll('[role="dialog"]')].filter((d) => !isErrorPopup(d) && d.getClientRects().length && titleOf(d));
    return titleOf(open[open.length - 1]);
  }

  // Screen-reader-only text (seen live: "Enable table equivalent for screen reader users" on a chart).
  const isAssistive = (el) => /\b(slds-assistive-text|assistiveText)\b/.test(typeof el.className === 'string' ? el.className : '');
  // Text without the assistive spans inside the element, when it has other text (src/pointerTarget.js).
  const visibleText = (el) => (globalThis.sftlPointer?.visibleText ? globalThis.sftlPointer.visibleText(el) : (el.innerText || '').trim());

  /**
   * In-App Guidance prompt around the target (dev org, checked live Dec 2026, issue #139), in any language:
   * - floating prompt or walkthrough step: one-floating-panel-content > section.slds-popover_prompt; title
   *   h2.slds-popover_prompt__heading, body lightning-formatted-rich-text.body, action a.footerAction or
   *   lightning-button.footerAction (a walkthrough's Next), dismiss lightning-button.dismiss, step count
   *   div.progress-indicator ("Step 1 of 2");
   * - docked prompt: div[role=dialog].slds-docked-composer holding force-declarative-docked-content; header
   *   h2.panelTitle (outside that element), title h3.header, body and action as above.
   * Returns { prompt: 'floating' | 'docked' | null, promptPart, promptTitle } (the prompt's title tells two prompts
   * with the same button text apart).
   */
  function promptHints(path) {
    const none = { prompt: null, promptPart: null, promptTitle: null };
    const cls = (el) => (typeof el.className === 'string' ? el.className : '');
    const tagOf = (el) => String(el.tagName || '').toLowerCase();
    const floating = path.find((el) => tagOf(el) === 'one-floating-panel-content');
    const content = path.find((el) => tagOf(el) === 'force-declarative-docked-content');
    const composer = path.find((el) => el.getAttribute?.('role') === 'dialog' && /\bslds-docked-composer\b/.test(cls(el)));
    const docked = !floating && (content || composer?.querySelector('force-declarative-docked-content'));
    if (floating && !path.some((el) => /\bslds-popover_prompt\b/.test(cls(el)))) return none;
    if (!floating && !docked) return none;
    let part = null;
    for (const el of path.slice(0, 12)) {
      const c = cls(el);
      const t = tagOf(el);
      if (/\bslds-popover_prompt__heading\b/.test(c) || (docked && t === 'h3' && /\bheader\b/.test(c))) part = 'title';
      else if (t === 'lightning-formatted-rich-text' && /\bbody\b/.test(c)) part = 'body';
      else if (/\bfooterAction\b/.test(c)) part = 'action';
      else if (/\bdismiss\b/.test(c) && /^(lightning-button|button)$/.test(t)) part = 'dismiss';
      else if (/\bprogress-indicator\b/.test(c) || /^floating-panel-content-steps-/.test(el.id || '')) part = 'steps';
      else if (docked && t === 'h2' && /\bpanelTitle\b/.test(c)) part = 'header';
      if (part) break;
    }
    const findIn = (el, pred) => deepFind(pred, el) || (el.shadowRoot ? deepFind(pred, el.shadowRoot) : null);
    const heading = floating
      ? findIn(floating, (e) => /\bslds-popover_prompt__heading\b/.test(cls(e)))
      : findIn(docked, (e) => tagOf(e) === 'h3' && /\bheader\b/.test(cls(e)));
    const promptTitle = (heading?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
    return { prompt: floating ? 'floating' : 'docked', promptPart: part, promptTitle };
  }

  /**
   * Chatbots and messaging (issue #140), by page marker, in any language (scratch org with Chatbot + LiveMessage,
   * checked live Dec 2026):
   * - Einstein Bot Builder (/chatbots/botBuilder.app, its address names botId, versionId, dialogId; a bot template's
   *   templateId, a bot block's blockId and versionId, #145, with the same tags): a message on the
   *   canvas is in builder_service_chatbots-step-preview-message, in Step Properties in
   *   builder_service_chatbots-message-step-properties (its div.slds-textarea; the field name above it is the
   *   builder's); a dialog name is a tr.row-is-dialog of the dialog list, or the dialog's heading
   *   (div.slds-item_detail in the canvas header); the Dialog Translations tab is a grid whose cells
   *   carry the column name in data-label (the last column is the language). Anything else is the builder's own text.
   * - A messaging component's page (/scrt_setup/messagingComponent.app?id=1md…): its name is the h1 of
   *   scrt_setup-messaging-component-builder-header.
   * - The agent's conversation (a messaging session's or chat transcript's Conversation tab, the console's chat):
   *   li.slds-chat-listitem in runtime_service_liveagentConversationData; li.slds-chat-listitem_inbound is what the
   *   customer typed, li.slds-chat-listitem_outbound what the bot, an automatic message or an agent sent (the name
   *   before "•" in .slds-chat-message__meta says who), li.slds-chat-listitem_bookend and other items are
   *   Salesforce's notices ("Chat started"). The meta line is the sender's name and the time.
   * Returns { chat, chatPart, chatDialogId, chatComponent, chatComponentId, chatSender, chatSenderName }.
   */
  function chatHints(path) {
    const none = { chat: null, chatPart: null, chatDialogId: null, chatComponent: null, chatComponentId: null, chatSender: null, chatSenderName: null };
    const cls = (el) => (typeof el.className === 'string' ? el.className : '');
    const tagOf = (el) => String(el.tagName || '').toLowerCase();
    const has = (pred) => path.some(pred);
    const item = path.find((el) => tagOf(el) === 'li' && /\bslds-chat-listitem\b/.test(cls(el)));
    if (item && has((el) => /\bruntime_service_liveagentConversationData\b/.test(el.getAttribute?.('data-aura-class') || '') || /\bslds-chat-list\b/.test(cls(el)))) {
      const c = cls(item);
      const meta = item.querySelector('.slds-chat-message__meta');
      const senderName = (meta?.textContent || '').split('•')[0].replace(/\s+/g, ' ').trim().slice(0, 200) || null;
      const onMeta = has((el) => /\bslds-chat-message__meta\b/.test(cls(el)));
      const sender = /\bslds-chat-listitem_inbound\b/.test(c) ? 'person' : /\bslds-chat-listitem_outbound\b/.test(c) ? 'outbound' : 'system';
      return { ...none, chat: 'conversation', chatPart: onMeta ? 'meta' : 'message', chatSender: sender, chatSenderName: sender === 'system' ? null : senderName };
    }
    if (location.pathname === '/scrt_setup/messagingComponent.app') {
      const header = deepFind((e) => tagOf(e) === 'scrt_setup-messaging-component-builder-header');
      const h1 = header && (deepFind((e) => tagOf(e) === 'h1', header.shadowRoot || header) || deepFind((e) => tagOf(e) === 'h1', header));
      const id = new URLSearchParams(location.search).get('id');
      return {
        ...none,
        chat: 'messagingComponent',
        chatComponent: (h1?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200) || null,
        chatComponentId: /^[a-zA-Z0-9]{15,18}$/.test(id || '') ? id : null,
      };
    }
    if (location.pathname !== '/chatbots/botBuilder.app' && !has((el) => tagOf(el).startsWith('builder_service_chatbots'))) return none;
    const hash = new URLSearchParams(location.hash.split('?')[1] || '');
    const dialogId = /^[a-zA-Z0-9]{15,18}$/.test(hash.get('dialogId') || '') ? hash.get('dialogId') : null;
    let part = 'builder';
    if (has((el) => tagOf(el) === 'builder_service_chatbots-step-preview-message')) part = 'message';
    else if (has((el) => tagOf(el) === 'builder_service_chatbots-message-step-properties') && has((el) => /\bslds-textarea\b/.test(cls(el)) || tagOf(el) === 'lightning-formatted-rich-text')) part = 'message';
    else if (has((el) => tagOf(el) === 'tr' && /\brow-is-dialog\b/.test(cls(el)))) part = 'dialog';
    else if (has((el) => /\bslds-item_detail\b/.test(cls(el))) && has((el) => /\bslds-card__header\b/.test(cls(el)))) part = 'dialog';
    else {
      // A cell of the Dialog Translations tab: the language column holds the bot's text, the others are the builder's.
      const td = path.find((el) => tagOf(el) === 'td' || (tagOf(el) === 'th' && el.getAttribute('scope') === 'row'));
      const row = td?.parentElement;
      if (td && tagOf(row) === 'tr' && !row.closest('table.slds-tree') && [...row.cells].filter((c) => c.getAttribute('data-label')).pop() === td) part = 'translation';
    }
    // The dialog list names a dialog by its row: the Id of the dialog pointed at is not on the page, only the open one's.
    return { ...none, chat: 'bot', chatPart: part, chatDialogId: part === 'dialog' && !has((el) => tagOf(el) === 'tr') ? dialogId : part === 'dialog' ? null : dialogId };
  }

  function elementText(path) {
    for (const el of path.slice(0, 6)) {
      if (isAssistive(el)) continue;
      const t = visibleText(el);
      if (t && t.length <= 300) return t.split('\n')[0].trim();
      const label = el.getAttribute('title') || el.getAttribute('aria-label');
      if (label) return label.trim();
    }
    return '';
  }

  // ---------- panel ----------

  let host = null;
  let root = null;

  // Keyboard and screen reader use (issue #136).
  let live = null; // the status region screen readers listen to: it stays while the panel is redrawn
  let returnTo = null; // where the page's focus was last: it goes back there when the panel closes
  let held = null; // the panel's last focused element and the boxes around it, for keepFocus
  let lastSaid = ''; // what the last drawing of the panel read out

  const focusedDeep = () => {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a;
  };

  document.addEventListener(
    'focusin',
    (e) => {
      if (!host || e.composedPath().includes(host)) return;
      returnTo = e.composedPath()[0];
      held = null;
    },
    true
  );
  // A click on the page leaves the panel too: a later redraw must not take the focus back.
  document.addEventListener('pointerdown', (e) => host && !e.composedPath().includes(host) && (held = null), true);

  // Escape closes the panel while the focus is in it. On window, before the page's own Escape handlers: a
  // Salesforce dialog behind the panel stays open. Text that is not saved, or still being saved, takes a second
  // Escape; a key held down is not a second one.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || e.isComposing || !host || !e.composedPath().includes(host)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const unsaved = [...root.querySelectorAll('textarea[data-dirty="1"], textarea[data-saving="1"]')].filter((ta) => !ta.dataset.warned);
      if (!unsaved.length) return void root.querySelector('.head .icon')?.click();
      for (const ta of unsaved) ta.dataset.warned = '1';
      const said = unsaved[0].dataset.saving
        ? 'Still saving. Press Escape again to close the panel without waiting for the answer.'
        : 'This text is not saved. Press Escape again to close the panel without saving it.';
      // A line of its own: the row's status can hold a save's error and its Go to translation button.
      const row = unsaved[0].parentElement;
      row.querySelector('.esc-warn')?.remove();
      const warning = el('div', 'error esc-warn', said);
      row.append(warning);
      warning.scrollIntoView({ block: 'nearest' }); // under Save, which a long panel can have scrolled out of view
      announce(said);
    },
    true
  );

  /**
   * A redraw, or a button turned off while it has the focus, drops the focus to the page: the next Tab would start
   * at the page's top. It goes to the same row or button, else to the nearest box still there.
   */
  function keepFocus() {
    if (!held || !host?.isConnected) return;
    // Somewhere else on the page (another field, a frame): leave it there.
    if (![null, document.body, document.documentElement, host].includes(document.activeElement)) return;
    const [was] = held;
    const now = root.activeElement;
    if (now ? !now.disabled : was.isConnected && !was.disabled) return;
    const box = held.find((n) => n !== was && n.isConnected && n.matches('.editor, .card, .row, .panel'));
    const panel = root.querySelector('.panel');
    const row = was.closest('.edit-row');
    let to = null;
    if (box && row) to = [...box.querySelectorAll('.edit-row')].find((x) => x.dataset.lang === row.dataset.lang && x.dataset.group === row.dataset.group)?.querySelector('textarea');
    else if (!box && /^(A|BUTTON)$/.test(was.tagName)) to = [...panel.querySelectorAll(was.tagName)].find((n) => !n.disabled && n.textContent === was.textContent);
    focusOn(to || box || panel);
  }

  function focusOn(node) {
    if (!node) return;
    if (!node.matches('a[href], button, select, textarea')) node.tabIndex = -1;
    node.focus({ preventScroll: true });
  }

  /**
   * Says `text` to a screen reader. A change in a region already on the page is read, not one that arrives filled;
   * it is emptied first, so the same message twice is read twice.
   */
  function announce(text) {
    const region = live;
    if (!region) return;
    clearTimeout(region.timer);
    region.textContent = '';
    region.timer = setTimeout(() => (region.textContent = text), 100);
  }

  /** An error line in the panel, read out. */
  function errorLine(text) {
    announce(text);
    return el('div', 'error', text);
  }

  /** What a screen reader hears when the panel is drawn. */
  function spoken(p, panel) {
    if (p.state === 'loading') return 'Searching your org…';
    if (p.state === 'error' || p.phase === 'error') return p.message;
    if (p.state === 'results') {
      const n = p.results?.length || 0;
      const first = p.results?.[0];
      const found = first ? `${n} result${n === 1 ? '' : 's'}. First: ${first.source}, ${first.title}.` : 'No match found.';
      const more = p.more?.length || 0;
      const similar = more ? ` ${more} similar text${more === 1 ? '' : 's'}.` : '';
      const rest = (p.overflow || []).map((k) => ` ${k.total - k.cards.length} of ${k.total} ${k.kind} shown.`).join('');
      return `${found}${rest}${similar}${p.warnings?.length ? ` ${NOT_ALL_READ}` : ''}`;
    }
    // Check this page: the count is left out while it runs, so it is not read again at every step.
    if (p.phase === 'collect') return 'Reading the texts on this page…';
    if (p.phase === 'running') return `Checking ${p.total} texts…`;
    const count = panel.querySelector(':scope > .muted');
    const gaps = panel.querySelector(':scope > .summary, :scope > .ok');
    return [count?.textContent, gaps?.textContent, p.cut && PAGE_CUT, p.warnings?.length && NOT_ALL_READ].filter(Boolean).join(' ');
  }

  /** Takes the panel off the page. The focus goes back to the page if the panel had it. */
  function dropPanel() {
    const back = document.activeElement === host && returnTo?.isConnected ? returnTo : null;
    host.remove();
    host = returnTo = held = live = null;
    back?.focus?.({ preventScroll: true });
  }

  /** "just now", "5 min ago", "3 h ago", "2 days ago". */
  function ageText(at) {
    const min = Math.floor((Date.now() - at) / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} h ago`;
    const d = Math.floor(h / 24);
    return `${d} day${d === 1 ? '' : 's'} ago`;
  }

  // The panel was closed during "Check this page": its progress and result stay hidden.
  let checkClosed = false;
  // The panel was closed: a lookup that still searched does not open it again. The next lookup does ('loading').
  // An error with no text ("No text found") has no search before it, so it always shows.
  let lookupClosed = false;
  const isClosedLookup = (p) => lookupClosed && (p.state === 'results' || (p.state === 'error' && !!p.text));

  function renderPanel(p) {
    // A new check (this panel's button or the toolbar popup) opens the panel again.
    if (p.state === 'pageCheck' && p.phase === 'collect') checkClosed = false;
    if (p.state === 'pageCheck' && checkClosed) return;
    if (p.state !== 'pageCheck') checkClosed = false;
    if (p.state === 'loading') lookupClosed = false;
    // A host taken out of the page by something else (a page script, another extension, a test) is made again:
    // drawn into a detached host, the panel never showed (issue #2: "did not open within 60 s").
    if (!host || !host.isConnected) {
      // Remove a panel left by a disconnected (pre-reload) copy: its buttons no longer work.
      document.querySelectorAll('#sftl-panel-host').forEach((h) => h.remove());
      host = document.createElement('div');
      host.id = 'sftl-panel-host';
      host.style.cssText = 'position:fixed;top:64px;right:16px;z-index:2147483647;';
      root = host.attachShadow({ mode: ON_SITE ? 'closed' : 'open' });
      live = el('div', 'sr-only');
      live.setAttribute('role', 'status');
      root.append(style(), live);
      root.addEventListener('focusin', (e) => {
        held = [];
        for (let n = e.target; n && n !== root; n = n.parentNode) held.push(n);
      });
      // A click moves the focus after this: what has it now is where closing goes back to (a frame sends no focusin).
      host.addEventListener('mousedown', () => document.activeElement !== host && (returnTo = focusedDeep()), true);
      new window.MutationObserver(keepFocus).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
      document.documentElement.appendChild(host);
    }
    loadFonts();
    // A running check reports its progress often: the panel stays, so the focus, the scroll and a click on Cancel do
    // too, and "Stopping…" stays (issue #145). 'collect' starts a new check, with a new panel.
    let panel = p.state === 'pageCheck' && p.phase === 'running' ? root.querySelector('.panel[data-progress]') : null;
    if (panel) showProgress(panel, p);
    else {
      panel = p.state === 'pageCheck' ? buildCheck(p) : build(p);
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', panel.querySelector('.title').textContent);
      panel.tabIndex = -1;
      root.querySelector('.panel')?.remove();
      root.append(panel);
    }
    // A running check reports again and again: its line is read once.
    const said = spoken(p, panel);
    if (p.phase !== 'running' || said !== lastSaid) announce(said);
    lastSaid = said;
    // Opened by Alt+Shift+T: a keyboard user starts in the panel, not at the top of the page.
    if (p.focus) {
      if (document.activeElement !== host) returnTo = focusedDeep();
      focusOn(panel);
    }
    if (p.state === 'results' || p.state === 'error') lastRequest = { text: p.text, hints: p.hints, urls: p.urls };
    if (p.state !== 'loading' && p.state !== 'pageCheck') lastPayload = p;
  }

  function build(p) {
    const panel = el('div', 'panel');
    const head = el('div', 'head');
    head.append(el('div', 'title', 'Where to translate'), closeButton(() => {
      lookupClosed = true;
      // A check started while this lookup searched (toolbar popup) is closed with it.
      checkClosed = true;
      ask({ type: 'sftl:checkPageCancel' }, 3000).catch(() => {});
      dropPanel();
    }));
    panel.append(head);
    if (p.text) panel.append(el('div', 'query', `"${p.text.length > 120 ? p.text.slice(0, 119) + '…' : p.text}"`));

    if (p.state === 'loading') {
      panel.append(el('div', 'muted', 'Searching your org…'));
      return panel;
    }
    if (p.state === 'error') {
      panel.append(el('div', 'error', p.message), myLanguage(), checkPageRow(), panelFoot(p));
      return panel;
    }

    panel.append(checkPageRow(), languagePicker(p.language));

    const meta = [];
    if (p.language?.user) meta.push(`Viewing in ${langName(p.language.user)}`);
    if (p.language?.orgDefault) meta.push(`org default ${langName(p.language.orgDefault)}`);
    if (p.contextObjects?.length) meta.push(`objects searched: ${p.contextObjects.join(', ')}`);
    if (meta.length) panel.append(el('div', 'muted', meta.join(' · ')));
    panel.append(myLanguage());

    const list = el('div', 'list');
    for (const r of p.results || []) list.append(card(r));
    panel.append(list);

    // Org-wide matches of one kind past the first few (issue #137): say how many there are, and list them on request.
    for (const { kind, total, cards } of p.overflow || []) {
      panel.append(showRest(`${total - cards.length} of ${total} ${kind} shown. Show the other ${cards.length}`, `List all ${total} ${kind} with this text`, cards, list));
    }
    if (p.more?.length) {
      const n = p.more.length;
      panel.append(showRest(`Show ${n} similar text${n === 1 ? '' : 's'} in your org`, 'Org text that shares words with what you pointed at', p.more, list));
    }
    if (p.notFoundHelp) {
      const nf = el('div', 'card');
      nf.append(el('div', 'card-title', 'No match found'));
      const ul = el('ul', 'notes');
      p.notFoundHelp.forEach((n) => ul.append(el('li', '', n)));
      nf.append(ul);
      panel.append(nf);
    }
    // How old the org-wide data is (page layouts, buttons and screen flows, read once per org).
    const parts = [p.orgIndex?.layouts && 'page layouts', p.orgIndex?.buttons && 'buttons', p.orgIndex?.flows && 'screen flows', p.orgIndex?.fieldSets && 'field sets', p.orgIndex?.sharingReasons && 'Apex sharing reasons', p.orgIndex?.workflowTasks && 'workflow task subjects'].filter(Boolean);
    const searched = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
    if (p.orgIndex?.at && searched) panel.append(el('div', 'muted', `Searched the ${searched} of the whole org (org data read ${ageText(p.orgIndex.at)}).`));
    for (const w of p.warnings || []) panel.append(el('div', 'warn', w));

    panel.append(panelFoot(p));
    return panel;
  }

  /** A line with a link that adds `results`' cards to `list`; the line then goes away. */
  function showRest(text, title, results, list) {
    const line = el('div', 'rest');
    line.append(
      button(text, 'link', title, (ev) => {
        const had = root.activeElement === ev.currentTarget;
        const cards = results.map((r) => card(r));
        list.append(...cards);
        line.remove();
        if (had) focusOn(cards[0]);
      })
    );
    return line;
  }

  // Under the results and under an error: a lookup that failed is the one to try again or report.
  function panelFoot(p) {
    const foot = el('div', 'foot');
    if (p.text) {
      foot.append(
        button('Refresh org data', 'link', 'Reload metadata from Salesforce', (ev) => {
          const b = ev.currentTarget;
          ask({ type: 'sftl:refresh', text: p.text, hints: lastRequest?.hints, ...(lastRequest?.urls?.length ? { urls: lastRequest.urls } : {}) }).catch((e) => b.after(errorLine(e.message)));
        }),
        document.createTextNode(' · ')
      );
    }
    foot.append(
      button('Test log', 'link', 'Open the log of lookups and errors', (ev) => openFromPanel(ev.currentTarget, 'sftl:openLog')),
      document.createTextNode(' · '),
      button('Missing translations', 'link', 'Open the report of texts with no translation in this org', (ev) => openFromPanel(ev.currentTarget, 'sftl:openReport')),
      document.createTextNode(' · '),
      button('Report a problem', 'link', 'Copy a report of this lookup to send to the person who gave you the extension', (ev) => reportProblem(ev.currentTarget)),
      // Version shows whether the extension was reloaded after an update.
      el('span', 'muted version', ` · v${chrome.runtime.getManifest?.().version || '?'}`)
    );
    return foot;
  }

  /** `text`: the text the card is for, on a Check this page row; else it is the text looked up. */
  function card(r, text) {
    // A confirmed "not translatable" result is the right answer but has no translation location.
    const conf = r.confidence === 'confirmed' && (r.source === 'Admin work required to translate' || r.source === 'Owned by Salesforce') ? 'confirmed-none' : r.confidence;
    const c = el('div', `card card-${conf}`);
    const top = el('div', 'card-top');
    top.append(el('span', `badge ${badgeClass(r.source)}`, r.source), el('span', `conf ${conf}`, confidenceText(conf)));
    c.append(top, el('div', 'card-title', r.title));
    if (r.subtitle) c.append(el('div', 'muted', r.subtitle));
    const ol = el('ol', 'steps');
    (r.steps || []).forEach((s) => ol.append(el('li', '', s)));
    c.append(ol);
    if (r.notes?.length) {
      const ul = el('ul', 'notes');
      r.notes.forEach((n) => ul.append(el('li', '', n)));
      c.append(ul);
    }
    const actions = el('div', 'actions');
    actions.append(...placeActions(r, text));
    if (r.copy) {
      actions.append(
        button(`Copy ${r.copy.length > 28 ? r.copyLabel || 'API name' : r.copy}`, 'btn secondary', `Copy ${r.copy}`, (ev) => {
          const b = ev.currentTarget;
          navigator.clipboard.writeText(r.copy).then(() => (b.textContent = 'Copied'), () => (b.textContent = 'Could not copy'));
        })
      );
    }
    if (r.edit) {
      actions.append(
        button('Edit translations', 'btn secondary', 'Type and save the translations of this item here', (ev) => toggleWorkbenchEditor(c, r, ev.currentTarget))
      );
    }
    if (r.goto?.page === 'label' && r.goto.labelId) {
      actions.append(
        button('Edit translations', 'btn secondary', "Type and save this label's translations here", (ev) => toggleLabelEditor(c, r, ev.currentTarget))
      );
    }
    c.append(actions);
    return c;
  }

  /** A card's "Go to translation" button and its page link ("Open label", …): on its card and on its "Check this page" row. */
  function placeActions(r, text) {
    const slot = el('div', 'place');
    // Drawn again when another "Translate into" language is picked: the user may translate only some (issue #181).
    slot.drawPlace = () => slot.replaceChildren(...placeButtons(r, text));
    slot.drawPlace();
    return [slot];
  }

  const drawPlaces = () => root?.querySelectorAll('.place').forEach((slot) => slot.drawPlace?.());

  /** In place of a button to a screen this user cannot use: why, and the text to send an admin. */
  function noAccess(r, block, text = lastRequest?.text) {
    const box = el('div', 'no-access');
    const others = block.kind === 'language' ? canTranslate(lastLanguage?.access) : [];
    box.append(el('div', 'warn', `${block.text}${others.length ? ` You can translate into ${others.join(', ')}: pick it under Translate into.` : ''}`));
    box.append(
      button('Copy request for admin', 'btn secondary', 'Copy a message with the text, the place, the language and the access you need', (ev) => {
        const b = ev.currentTarget;
        navigator.clipboard
          .writeText(requestText({ text, where: `${r.source}: ${r.title}` }, targetLang, block))
          .then(() => (b.textContent = 'Copied'))
          .catch(() => (b.textContent = 'Could not copy'));
      })
    );
    return box;
  }

  function placeButtons(r, text) {
    const out = [];
    const access = lastLanguage?.access;
    const block = gotoBlock(r.goto, targetLang, lastLanguage?.orgDefault, access);
    const noLink = r.linkText ? linkBlock(r.url, access) : null;
    if (block || (noLink && !r.goto)) out.push(noAccess(r, block || noLink, text));
    if (r.goto && !block) {
      out.push(
        button('Go to translation', 'btn', 'Open the exact translation screen and fill in the choices', (ev) => {
          const b = ev.currentTarget;
          b.textContent = 'Opening…';
          ask({ type: 'sftl:goto', goto: r.goto, lang: targetLang, orgDefault: lastLanguage?.orgDefault })
            .then((res) => {
              if (res?.error) throw new Error(res.error);
              b.textContent = 'Go to translation';
              if (res?.note) showCardNote(b, res.note);
            })
            .catch((e) => {
              b.textContent = 'Go to translation';
              showCardError(b, e.message);
              logEvent('error', 'panel', `Go to translation failed: ${e.message}`, { title: r.title, goto: r.goto, lang: targetLang });
            });
        })
      );
    }
    if (r.linkText && !noLink) {
      const a = el('a', r.goto ? 'btn secondary' : 'btn', r.linkText);
      a.href = new URL(r.url, ORG_ORIGIN).href;
      a.target = '_blank';
      a.rel = 'noopener';
      out.push(a);
    }
    return out;
  }

  // ---------- "Check this page" (issue #82): every text on the page, gaps first ----------

  function checkPageRow(fresh = false) {
    const row = el('div', 'actions check-start');
    row.append(
      button(fresh ? 'Check again' : 'Check this page', 'btn secondary', 'Look up every text on this page and list where each one is translated', (ev) => {
        const b = ev.currentTarget;
        b.disabled = true;
        ask({ type: 'sftl:checkPage', fresh }).catch((e) => {
          b.disabled = false;
          b.after(errorLine(e.message));
        });
      })
    );
    return row;
  }

  /** The progress line and bar of a running check. */
  function showProgress(panel, p) {
    panel.querySelector('.progress').textContent = p.phase === 'collect' ? 'Reading the texts on this page…' : `Checking ${p.done} of ${p.total} texts…`;
    panel.querySelector('.bar-fill').style.width = `${p.total ? Math.round((100 * p.done) / p.total) : 0}%`;
  }

  function buildCheck(p) {
    const panel = el('div', 'panel');
    const head = el('div', 'head');
    // Closing stops a running check, and its later messages do not open the panel again.
    head.append(
      el('div', 'title', 'Texts on this page'),
      closeButton(() => {
        checkClosed = true;
        lookupClosed = true;
        if (p.phase === 'collect' || p.phase === 'running') ask({ type: 'sftl:checkPageCancel' }, 3000).catch(() => {});
        dropPanel();
      })
    );
    panel.append(head);
    if (p.phase === 'collect' || p.phase === 'running') {
      panel.dataset.progress = '1';
      const bar = el('div', 'bar');
      bar.append(el('div', 'bar-fill'));
      const actions = el('div', 'actions');
      actions.append(
        button('Cancel', 'btn secondary', 'Stop checking. The texts checked so far are listed.', (ev) => {
          const b = ev.currentTarget;
          b.disabled = true;
          b.textContent = 'Stopping…';
          // Not stopped: the panel stays, so Cancel has to come back for another try.
          const again = () => {
            b.disabled = false;
            b.textContent = 'Cancel';
          };
          ask({ type: 'sftl:checkPageCancel' }, 3000).then((r) => r?.ok === false && again(), again);
        })
      );
      panel.append(el('div', 'muted progress'), bar, actions);
      showProgress(panel, p);
      return panel;
    }
    if (p.phase === 'error') {
      panel.append(el('div', 'error', p.message), checkPageRow(true), checkFoot());
      return panel;
    }

    const rows = p.rows || [];
    const c = p.counts || {};
    const viewing = p.language?.user;
    const other = viewing && p.language.orgDefault && viewing !== p.language.orgDefault;
    panel.append(
      el('div', 'muted', p.cancelled ? `Stopped: ${rows.length} of ${p.total} texts checked in ${p.seconds} s.` : `${rows.length} text${rows.length === 1 ? '' : 's'} checked in ${p.seconds} s.`)
    );
    if (p.overLimit) panel.append(el('div', 'muted', `The page shows ${p.found} texts: the first ${p.total} were checked.`));
    if (p.cut) panel.append(el('div', 'warn', PAGE_CUT));
    // What the lookups could not read (issue #188): a text that is only there shows as "No match found".
    if (p.warnings?.length) panel.append(el('div', 'warn', NOT_ALL_READ), ...p.warnings.map((w) => el('div', 'warn', w)));
    const gaps = [
      c.admin && `${c.admin} Admin work required`,
      c.missing && `${c.missing} not translated into ${langName(viewing)}`,
      c.nomatch && `${c.nomatch} with no match`,
      c.error && `${c.error} not checked`,
    ].filter(Boolean);
    if (gaps.length) panel.append(el('div', 'summary', `${gaps.join(' · ')}. These come first.`));
    else if (rows.length) panel.append(el('div', 'ok', 'Every text was found.'));
    if (viewing && !other) panel.append(el('div', 'muted', `You view the org default language (${langName(viewing)}). Switch to the language you test to see which texts have no translation in it.`));
    if (p.checkId && rows.length) {
      const actions = el('div', 'actions');
      actions.append(
        button('Open in new tab', 'btn', 'Show this list in a full-width tab, with filters, sorting and CSV export', (ev) => {
          const b = ev.currentTarget;
          ask({ type: 'sftl:openCheck', id: p.checkId }, 3000).catch((e) => showCardError(b, e.message));
        })
      );
      panel.append(actions);
    }
    panel.append(myLanguage(), languagePicker(p.language));

    const list = el('div', 'list');
    for (const r of rows) list.append(checkRow(r));
    if (!rows.length) list.append(el('div', 'muted', 'No texts to check on this page.'));
    panel.append(checkFilter(rows, list, viewing), list, checkPageRow(true), checkFoot());
    return panel;
  }

  /** "Show": all rows or those of one status. Rows are hidden, not drawn again, so open details and typed text stay. */
  function checkFilter(rows, list, viewing) {
    const statuses = statusChoices(rows, viewing);
    if (statuses.length < 2) return ''; // nothing to choose between
    const wrap = el('label', 'lang', 'Show ');
    const sel = el('select', 'lang-select');
    sel.append(new Option(`All (${rows.length})`, ''));
    for (const s of statuses) sel.append(new Option(`${s.name} (${s.count})`, s.status));
    sel.addEventListener('change', () => {
      rows.forEach((r, i) => (list.children[i].hidden = !!sel.value && r.status !== sel.value));
    });
    wrap.append(sel);
    return wrap;
  }

  function checkRow(r) {
    const row = el('div', `row row-${r.status}`);
    const top = el('div', 'row-top');
    top.append(el('span', 'row-text', r.text), el('span', `status s-${r.status}`, statusText(r)));
    row.append(top);
    const kind = KIND_TEXT[r.kind];
    if (r.card) {
      // No match: the top card is another text that shares words, so its buttons stay in Details.
      const nomatch = r.status === 'nomatch';
      row.append(el('div', 'muted', `${kind ? `${kind} · ` : ''}${nomatch ? 'Closest text: ' : ''}${r.card.source}: ${r.card.title}`));
      const actions = el('div', 'actions');
      actions.append(
        ...(nomatch ? [] : placeActions(r.card, r.text)),
        button('Details', 'link', 'Show the full card for this text', (ev) => {
          const b = ev.currentTarget;
          const open = row.querySelector('.card');
          if (open) {
            open.remove();
            b.textContent = 'Details';
          } else {
            row.append(card(r.card, r.text));
            b.textContent = 'Hide details';
          }
        })
      );
      row.append(actions);
    } else {
      row.append(el('div', 'muted', r.status === 'error' ? r.note : `${kind ? `${kind}. ` : ''}${NO_ENTRY}`));
    }
    return row;
  }

  function checkFoot() {
    const foot = el('div', 'foot');
    if (lastPayload?.state === 'results') {
      foot.append(
        button(`Back to "${lastPayload.text.length > 30 ? lastPayload.text.slice(0, 29) + '…' : lastPayload.text}"`, 'link', 'Show the last lookup again', () => renderPanel(lastPayload)),
        document.createTextNode(' · ')
      );
    }
    foot.append(
      button('Test log', 'link', 'Open the log of lookups and errors', (ev) => openFromPanel(ev.currentTarget, 'sftl:openLog')),
      el('span', 'muted version', ` · v${chrome.runtime.getManifest?.().version || '?'}`)
    );
    return foot;
  }

  // ---------- custom label editor (issue #25): save a translation through the Tooling API ----------

  const MAX_LABEL_VALUE = 1000;
  const CACHE_NOTE = 'Salesforce pages show the new text after Lightning refreshes its label cache, which takes a few minutes.';

  function toggleLabelEditor(c, r, b) {
    const open = c.querySelector('.editor');
    if (open) {
      open.remove();
      b.textContent = 'Edit translations';
      return;
    }
    b.textContent = 'Close editor';
    const box = el('div', 'editor');
    c.append(box);
    loadLabelEditor(box, r);
  }

  function loadLabelEditor(box, r) {
    box.replaceChildren(el('div', 'muted', 'Reading the label…'));
    ask({ type: 'sftl:labelEdit', op: 'load', labelId: r.goto.labelId }, 20000)
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        renderLabelEditor(box, r, res);
      })
      .catch((e) => {
        box.replaceChildren(errorLine(e.message), button('Reload', 'link', 'Read the label again', () => loadLabelEditor(box, r)));
      });
  }

  function renderLabelEditor(box, r, ed) {
    // The card's "Go to translation" opens Edit or New by these Ids: keep them in step with the org.
    r.goto.existing = Object.fromEntries(ed.languages.filter((l) => l.id).map((l) => [l.code, l.id]));
    const head = el('div', 'edit-head');
    head.append(
      el('span', 'muted', `${langName(ed.label.language)} (the label's own language): "${ed.label.value}"`),
      button('Reload', 'link', 'Read the label again from Salesforce', () => loadLabelEditor(box, r))
    );
    box.replaceChildren(head);
    if (!ed.languages.length) {
      box.append(el('div', 'muted', "No active translation languages besides the label's own language. Setup → Translation Language Settings adds and activates them."));
      return;
    }
    for (const lang of ed.languages) box.append(languageRow(box, r, lang));
  }

  function languageRow(box, r, lang) {
    return translationRow({
      lang,
      current: lang.value,
      max: MAX_LABEL_VALUE,
      removable: !!lang.id,
      send: (op, text) =>
        ask({ type: 'sftl:labelEdit', op, labelId: r.goto.labelId, language: lang.code, value: op === 'remove' ? null : text }, 30000).then((res) => {
          if (res?.error) throw new Error(res.error);
          // Show the org's values, read back after the write; text typed in the other boxes stays.
          keepTyped(box, () => renderLabelEditor(box, r, res.editor));
          showRowStatus(
            box,
            lang.code,
            op === 'remove'
              ? `Removed. Salesforce has no ${lang.name} translation for this label now. ${CACHE_NOTE}`
              : res.saved == null
                ? 'Saved, but the read-back did not return it yet. Click Reload.'
                : `Saved. Salesforce now has: "${res.saved}". ${CACHE_NOTE}`
          );
        }),
      onError: (op, e) => logEvent('error', 'panel', `Label ${op} failed: ${e.message}`, { title: r.title, lang: lang.code }),
    });
  }

  /** Draws the editor again with `draw`, then puts back text typed but not saved in the other boxes. */
  function keepTyped(box, draw) {
    const key = (row) => `${row.dataset.group ?? ''}|${row.dataset.lang}`;
    const typed = new Map([...box.querySelectorAll('.edit-row')].filter((row) => row.querySelector('textarea')?.dataset.dirty === '1').map((row) => [key(row), row.querySelector('textarea').value]));
    draw();
    for (const row of box.querySelectorAll('.edit-row')) {
      const ta = row.querySelector('textarea');
      if (!ta || !typed.has(key(row))) continue;
      ta.value = typed.get(key(row));
      ta.dispatchEvent(new Event('input'));
    }
  }

  /** The saved message on the row of `code` (in group `group`) after the editor was drawn again. */
  function showRowStatus(box, code, text, group = null) {
    const fresh = [...box.querySelectorAll('.edit-row')].find((x) => x.dataset.lang === code && (group == null || x.dataset.group === String(group)));
    const msg = fresh?.querySelector('.edit-status');
    if (!msg) return;
    msg.className = 'ok edit-status';
    msg.textContent = text;
    announce(text);
  }

  /**
   * One language's text box with Save (and Remove when `removable`): the editor row of #25, shared by the custom
   * label and Translation Workbench editors. `send(op, text)` writes and draws the editor again; when it
   * fails, the row shows the error and can be used again.
   */
  /**
   * One language's edit box. `max`: the longest translation Salesforce takes; `tooLong`: the message when the typed
   * text is longer (it names the limit). No maxLength on the box: it would cut pasted text without a word.
   * `onRemove(status, button)`: Remove does that instead of writing (Workbench, issue #102: one click, as it only
   * opens the Translate page).
   */
  function translationRow({ lang, current, max, tooLong, removable, send, onError, onRemove, grammar }) {
    const row = el('div', 'edit-row');
    const head = el('div', 'edit-head');
    head.append(el('span', 'edit-lang', `${lang.name} (${lang.code})`), el('span', 'muted', current != null ? 'Translated' : 'No translation yet'));
    // A Rename Tabs name (issue #21): the gender and starts-with saved with it in this language (grammarLine).
    const grammarRow = grammar?.text
      ? el('div', grammar.missing.length ? 'warn grammar' : 'muted grammar', grammar.missing.length ? `${grammar.text}. Salesforce builds articles (le/la, der/die/das) from the ${grammar.missing.join(' and ')}: pick it on Rename Tabs and Labels (Go to translation).` : grammar.text)
      : null;
    const ta = el('textarea', 'edit-text');
    ta.rows = 2;
    ta.value = current ?? '';
    ta.setAttribute('aria-label', `${lang.name} translation`);
    const count = el('span', 'muted edit-count');
    const status = el('div', 'muted edit-status');
    const save = button('Save', 'btn', `Save the ${lang.name} translation in Salesforce`, () => run('save'));
    const acts = el('div', 'actions');
    acts.append(save);
    let remove = null;
    if (removable && onRemove) {
      remove = button('Remove', 'btn secondary', `Open the Translate page with the steps to clear the ${lang.name} translation`, () => onRemove(status, remove));
      acts.append(remove);
    } else if (removable) {
      remove = button('Remove', 'btn secondary', `Delete the ${lang.name} translation in Salesforce`, () => {
        // Two clicks: a removed translation can only be typed again.
        if (remove.dataset.armed !== '1') {
          remove.dataset.armed = '1';
          remove.textContent = 'Click again to remove';
          status.textContent = '';
          return;
        }
        run('remove');
      });
      acts.append(remove);
    }
    acts.append(count);
    let overShown = false;
    const update = () => {
      const n = ta.value.length;
      const over = n > max;
      count.textContent = `${n} / ${max}`;
      count.classList.toggle('over', over);
      save.disabled = over || !ta.value.trim() || ta.value === (current ?? '');
      ta.dataset.dirty = ta.value === (current ?? '') ? '' : '1';
      if (over) {
        status.className = 'error edit-status';
        status.textContent = tooLong || `A translation holds at most ${max} characters.`;
      } else if (overShown) {
        status.className = 'muted edit-status';
        status.textContent = '';
      }
      overShown = over;
    };
    ta.addEventListener('input', () => {
      delete ta.dataset.warned; // new typing: Escape warns again
      row.querySelector('.esc-warn')?.remove();
      update();
    });
    update();

    function run(op) {
      save.disabled = true;
      if (remove) remove.disabled = true;
      status.className = 'muted edit-status';
      status.textContent = op === 'remove' ? 'Removing…' : 'Saving…';
      // The row being saved is drawn fresh from the org: it is not typed text to keep.
      ta.dataset.dirty = '';
      if (op === 'save') ta.dataset.saving = '1';
      delete ta.dataset.warned;
      row.querySelector('.esc-warn')?.remove();
      send(op, ta.value).catch((e) => {
        delete ta.dataset.saving;
        delete ta.dataset.warned;
        row.querySelector('.esc-warn')?.remove();
        status.className = 'error edit-status';
        status.textContent = e.message;
        announce(e.message);
        update();
        if (remove) {
          remove.disabled = false;
          remove.dataset.armed = '';
          remove.textContent = 'Remove';
        }
        onError?.(op, e, status, ta.value);
      });
    }

    row.dataset.lang = lang.code;
    row.append(head, ...(grammarRow ? [grammarRow] : []), ta, acts, status);
    return row;
  }

  // ---------- Translation Workbench editor (issue #29): save through the Metadata API ----------

  const RENAME_EDIT_KINDS = new Set(['renamedObject', 'renamedField']);
  // Kinds whose rows offer no Remove: Rename Tabs names (only the page's Reset clears one) and bot texts (issue #16:
  // no Translate page holds them; the card's Go to translation opens the bot builder's row).
  const NO_REMOVE_KINDS = new Set([...RENAME_EDIT_KINDS, 'botText']);

  /** Go to translation for a Rename Tabs name Salesforce takes only with more picked (issue #32): the page opens with `typed` filled in. */
  function renameFillButton(r, lang, typed) {
    const b = button('Go to translation', 'btn secondary', `Open Rename Tabs and Labels in ${lang.name} with your text filled in`, () => {
      b.disabled = true;
      ask({ type: 'sftl:goto', goto: r.goto, lang: lang.code, orgDefault: lastLanguage?.orgDefault, value: typed })
        .then((res) => {
          if (res?.error) throw new Error(res.error);
        })
        .catch((e) => {
          showCardError(b, e.message);
          logEvent('error', 'panel', `Go to translation failed: ${e.message}`, { title: r.title, goto: r.goto, lang: lang.code });
        })
        .finally(() => (b.disabled = false));
    });
    const wrap = el('div', 'actions');
    wrap.append(b);
    return wrap;
  }

  const WORKBENCH_CACHE_NOTE = 'Salesforce pages in that language show the new text after a reload; Lightning can take a few minutes to refresh its label cache.';

  function toggleWorkbenchEditor(c, r, b) {
    const open = c.querySelector('.editor');
    if (open) {
      open.remove();
      b.textContent = 'Edit translations';
      return;
    }
    b.textContent = 'Close editor';
    const box = el('div', 'editor');
    c.append(box);
    loadWorkbenchEditor(box, r);
  }

  function loadWorkbenchEditor(box, r, after = null) {
    box.replaceChildren(el('div', 'muted', 'Reading the translations…'));
    ask({ type: 'sftl:workbenchEdit', op: 'load', target: r.edit }, 30000)
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        renderWorkbenchEditor(box, r, res);
        after?.();
      })
      .catch((e) => {
        box.replaceChildren(errorLine(e.message), button('Reload', 'link', 'Read the translations again', () => loadWorkbenchEditor(box, r)));
      });
  }

  function renderWorkbenchEditor(box, r, ed) {
    const head = el('div', 'edit-head');
    head.append(
      el('span', 'muted', 'Saved in Salesforce through the Metadata API, one translation at a time.'),
      button('Reload', 'link', 'Read the translations again from Salesforce', () => loadWorkbenchEditor(box, r))
    );
    box.replaceChildren(head);
    if (!ed.languages.length) {
      box.append(el('div', 'muted', 'No active translation languages besides the org default language. Setup → Translation Language Settings adds and activates them.'));
      return;
    }
    ed.items.forEach((item, i) => {
      // A section name is in each page layout that has it, with its own translation there.
      if (item.layout) box.append(el('div', 'edit-lang', `Page layout: ${item.layout}`));
      for (const lang of ed.languages) {
        const row = translationRow({
          lang,
          current: item.values[lang.code],
          max: item.max,
          tooLong: item.tooLong,
          // Rename Tabs names (issue #32): only the page's Reset clears one, and it clears the object's every name.
          removable: item.values[lang.code] != null && !NO_REMOVE_KINDS.has(item.target.kind),
          grammar: item.grammar?.[lang.code] || null,
          onRemove: (status, b) => guidedRemove(box, r, item, i, lang, status, b),
          send: (op, text) =>
            ask({ type: 'sftl:workbenchEdit', op: 'save', target: item.target, language: lang.code, value: text }, 60000).then((res) => {
              if (res?.error) throw Object.assign(new Error(res.error), { code: res.code || null });
              dropPendingRemove(box, i, lang.code); // a new value replaces a Remove not done yet
              const message = !res.readBack
                ? 'Saved, but the read-back failed. Click Reload.'
                : res.saved == null
                  ? 'Saved, but Salesforce shows no translation yet. Click Reload.'
                  : `Saved. Salesforce now has: "${res.saved}". ${res.note || WORKBENCH_CACHE_NOTE}`;
              const show = () => showRowStatus(box, lang.code, message, i);
              // The editor read again after the save; when that read failed, read it once more.
              if (res.editor) {
                keepTyped(box, () => renderWorkbenchEditor(box, r, res.editor));
                show();
              } else loadWorkbenchEditor(box, r, show);
            }),
          onError: (op, e, status, typed) => {
            if (e.code === 'RENAME_FIRST') status.append(renameFillButton(r, lang, typed));
            logEvent('error', 'panel', `Workbench save failed: ${e.message}`, { title: r.title, lang: lang.code, edit: item.target });
          },
        });
        row.dataset.group = String(i);
        box.append(row);
      }
    });
  }

  // ---------- guided Remove (issue #102): the Metadata API cannot clear a Workbench translation ----------
  // Remove opens the Translate page at that one value; back on this tab, the editor reads it again.

  // One entry per editor row with a Remove not yet seen done: { box, r, code, name, group, reading, again }.
  const pendingRemoves = new Set();
  const findPending = (box, group, code) => [...pendingRemoves].find((p) => p.box === box && p.group === group && p.code === code);
  const dropPendingRemove = (box, group, code) => pendingRemoves.delete(findPending(box, group, code));
  const rowStatus = (box, group, code) => [...box.querySelectorAll('.edit-row')].find((x) => x.dataset.lang === code && x.dataset.group === String(group))?.querySelector('.edit-status');

  const removeSteps = (name) => [
    'On the Translate page that opened, double-click the translation cell of the marked row.',
    'Delete all the text, then click Save.',
    `Come back to this tab: the panel reads the ${name} translation again.`,
  ];

  /** Remove's steps, with Check again, in a row's status. */
  function showRemoveSteps(p, status, intro) {
    const ol = el('ol', 'steps');
    removeSteps(p.name).forEach((t) => ol.append(el('li', '', t)));
    status.className = 'muted edit-status';
    announce([intro, ...removeSteps(p.name)].join(' '));
    status.replaceChildren(el('div', '', intro), ol, button('Check again', 'link', `Read the ${p.name} translation again from Salesforce`, () => rereadRemoved(p)));
  }

  function guidedRemove(box, r, item, group, lang, status, b) {
    b.disabled = true;
    b.textContent = 'Opening…';
    ask({ type: 'sftl:workbenchRemove', goto: r.goto, lang: lang.code, layout: item.layout })
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        dropPendingRemove(box, group, lang.code);
        const p = { box, r, code: lang.code, name: lang.name, group };
        pendingRemoves.add(p);
        showRemoveSteps(p, status, `Salesforce clears a Workbench translation only on its Translate page. To remove the ${lang.name} translation:`);
      })
      .catch((e) => {
        status.className = 'error edit-status';
        status.textContent = e.message;
        announce(e.message);
        logEvent('error', 'panel', `Workbench Remove failed: ${e.message}`, { title: r.title, lang: lang.code, edit: item.target });
      })
      .finally(() => {
        b.disabled = false;
        b.textContent = 'Remove';
      });
  }

  /**
   * Draws the editor again and puts back each other row's message (a save's, another Remove's steps): the
   * nodes themselves, so their buttons keep working.
   */
  function redrawKeepingStatus(box, draw) {
    const kept = [...box.querySelectorAll('.edit-row')]
      .map((row) => ({ group: row.dataset.group, code: row.dataset.lang, status: row.querySelector('.edit-status') }))
      .filter((k) => k.status?.childNodes.length);
    keepTyped(box, draw);
    for (const k of kept) {
      const fresh = rowStatus(box, k.group, k.code);
      if (fresh && !fresh.childNodes.length) {
        fresh.className = k.status.className;
        fresh.replaceChildren(...k.status.childNodes);
      }
    }
  }

  /** Reads the translation of a pending Remove again and says whether Salesforce still has it. */
  function rereadRemoved(p) {
    if (!pendingRemoves.has(p)) return;
    if (!p.box.isConnected) return void pendingRemoves.delete(p);
    // A return while a read is under way: read once more after it, as the value can have changed since.
    if (p.reading) return void (p.again = true);
    p.reading = true;
    p.again = false;
    ask({ type: 'sftl:workbenchEdit', op: 'reread', target: p.r.edit, language: p.code }, 30000)
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        if (!pendingRemoves.has(p)) return; // saved over or removed meanwhile
        redrawKeepingStatus(p.box, () => renderWorkbenchEditor(p.box, p.r, res));
        const status = rowStatus(p.box, p.group, p.code);
        const left = res.items[p.group]?.values[p.code];
        if (left == null) {
          pendingRemoves.delete(p);
          showRowStatus(p.box, p.code, `Removed. Salesforce has no ${p.name} translation now. ${WORKBENCH_CACHE_NOTE}`, p.group);
        } else if (status) showRemoveSteps(p, status, `Salesforce still has "${left}" for ${p.name}. To remove it:`);
      })
      .catch((e) => {
        const status = rowStatus(p.box, p.group, p.code);
        if (status) {
          status.className = 'error edit-status';
          announce(e.message);
          status.replaceChildren(el('div', '', e.message), button('Check again', 'link', 'Read the translation again from Salesforce', () => rereadRemoved(p)));
        }
      })
      .finally(() => {
        p.reading = false;
        if (p.again) rereadRemoved(p);
      });
  }

  // Back on this tab after the Translate page: read each pending Remove again.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) for (const p of [...pendingRemoves]) rereadRemoved(p);
  });

  // ---------- the user's own Salesforce language (issue #46) ----------

  /** "Switch my language": a picker and Switch back. Saves the signed-in user's own language, then reloads the page. Not on a site page: that shows the site user's language. */
  function myLanguage() {
    if (ON_SITE) return '';
    const wrap = el('div', 'my-lang');
    const b = button('Switch my language', 'link', 'View Salesforce in another language, then switch back', () => {
      const open = wrap.querySelector('.editor');
      if (open) {
        open.remove();
        b.textContent = 'Switch my language';
        return;
      }
      b.textContent = 'Close language switch';
      const box = el('div', 'editor');
      wrap.append(box);
      loadMyLanguage(box);
    });
    wrap.append(b);
    return wrap;
  }

  function loadMyLanguage(box) {
    box.replaceChildren(el('div', 'muted', 'Reading your language…'));
    ask({ type: 'sftl:myLanguage', op: 'load' }, 20000)
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        renderMyLanguage(box, res);
      })
      .catch((e) => {
        box.replaceChildren(errorLine(e.message), button('Reload', 'link', 'Read your language again', () => loadMyLanguage(box)));
      });
  }

  function renderMyLanguage(box, me) {
    // The user name says whose language changes (an admin can be logged in as someone else).
    box.replaceChildren(el('div', 'muted', `${me.username}: ${langName(me.current)}`));
    if (me.blocked) {
      box.append(el('div', 'error', me.blocked));
      return;
    }
    const sel = el('select', 'lang-select');
    sel.setAttribute('aria-label', 'My Salesforce language');
    const others = me.languages.filter((c) => c !== me.current).sort((a, b) => langName(a).localeCompare(langName(b)));
    sel.append(new Option('Pick a language', ''));
    others.forEach((code) => sel.append(new Option(`${langName(code)} (${code})`, code)));
    const go = button('Switch', 'btn', 'Save this language on your Salesforce user, then reload the page', () => send({ op: 'switch', language: sel.value }));
    const back = me.before ? button(`Switch back to ${langName(me.before)}`, 'btn secondary', 'Save the language you had before, then reload the page', () => send({ op: 'back' })) : null;
    const status = el('div', 'muted', 'Changes the language of all your Salesforce pages and reloads this one. Save your work on this page first.');
    const update = (busy = false) => {
      sel.disabled = busy;
      go.disabled = busy || !sel.value;
      if (back) back.disabled = busy;
    };
    sel.addEventListener('change', () => update());
    update();
    const acts = el('div', 'actions');
    acts.append(sel, go);
    if (back) acts.append(back);
    box.append(acts, status);

    function send(change) {
      update(true);
      status.className = 'muted';
      status.textContent = 'Saving…';
      ask({ type: 'sftl:myLanguage', username: me.username, ...change }, 30000)
        .then((res) => {
          if (res?.error) throw new Error(res.error);
          status.className = 'ok';
          status.textContent = `Saved: ${langName(res.language)}. Reload this page to see it.`;
          location.reload();
        })
        .catch((e) => {
          status.className = 'error';
          status.textContent = e.message;
          announce(e.message);
          update();
        });
    }
  }

  // ---------- target language ----------

  let targetLang = '';
  let lastLanguage = null;
  // The language picked in "Translate into" (issue #124): null until one is picked, '' is "(choose on the page)".
  // background.js keeps it until the browser closes, so every redraw, page and tab starts on it.
  let chosenLang = null;
  let picks = 0;

  /**
   * Starts on the language picked before. Until one is picked: the language the user views the page in, as the cards say ("Language: French (the language you
   * are viewing now)"), else the org's default language; every other language can be picked. Issue #2: it was the
   * org default, so a French user's Go to translation opened the English rows.
   */
  function languagePicker(language) {
    lastLanguage = language || null;
    const orgDefault = language?.orgDefault || '';
    const wrap = el('label', 'lang', 'Translate into ');
    const sel = el('select', 'lang-select');
    for (const [text, code] of languageOptions(orgDefault, language?.user || null)) sel.append(new Option(text, code));
    const show = () => {
      // A pick from another org may name a language this list does not have.
      const offered = [...sel.options].some((o) => o.value === chosenLang);
      targetLang = offered ? chosenLang : language?.user || orgDefault;
      sel.value = targetLang;
      drawPlaces();
    };
    show();
    sel.addEventListener('change', () => {
      picks += 1;
      chosenLang = targetLang = sel.value;
      drawPlaces();
      ask({ type: 'sftl:translateInto', lang: chosenLang }, 3000).catch(() => {});
    });
    // Another tab, or the page before this one, may have picked. A pick made while this asks wins.
    const asked = picks;
    ask({ type: 'sftl:translateInto' }, 3000)
      .then((res) => {
        if (picks !== asked || typeof res?.lang !== 'string') return;
        chosenLang = res.lang;
        show();
      })
      .catch(() => {});
    wrap.append(sel);
    return wrap;
  }

  function badgeClass(source) {
    return (
      {
        'Custom Labels': 'b-label',
        'Rename Tabs and Labels': 'b-rename',
        'Translation Workbench': 'b-workbench',
        'Einstein Bot Builder': 'b-workbench',
        'Workbench Override (package)': 'b-override',
        'Data Translation (record data)': 'b-data',
        'Custom translation object': 'b-data',
        'Admin work required to translate': 'b-none',
        'Owned by Salesforce': 'b-none',
      }[source] || 'b-context'
    );
  }

  function confidenceText(c) {
    // "Same text" (not "Exact match"): equal words do not prove this is where the text comes from.
    return { confirmed: 'Confirmed Location', 'confirmed-none': 'Not Translatable', exact: 'Same text', partial: 'Similar text', context: 'From page area' }[c] || c;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text; // never innerHTML: org data may contain markup
    return e;
  }

  const RELOAD_MSG = 'The extension was reloaded. Refresh this Salesforce page (F5), then try again.';

  /** sendMessage that always settles: handles a disconnected extension, errors, and no reply. */
  function ask(msg, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      if (!window.__sftlAlive()) return reject(new Error(RELOAD_MSG));
      const timer = setTimeout(() => reject(new Error('No reply from the extension. Refresh this page (F5) and try again.')), timeoutMs);
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          clearTimeout(timer);
          const err = chrome.runtime.lastError;
          if (err) reject(new Error(/context invalidated|receiving end/i.test(err.message) ? RELOAD_MSG : err.message));
          else resolve(res);
        });
      } catch (e) {
        clearTimeout(timer);
        reject(new Error(/context invalidated/i.test(e.message) ? RELOAD_MSG : e.message));
      }
    });
  }

  function showCardNote(fromEl, message) {
    const actions = fromEl.closest('.actions');
    actions?.parentElement.querySelector('.card-note')?.remove();
    actions?.after(el('div', 'muted card-note', message));
    announce(message);
  }

  /** A footer link that opens a page of the extension: says why when it did not open. */
  function openFromPanel(b, type) {
    const drop = () => b.parentElement.querySelector('.foot-error')?.remove();
    drop(); // an earlier link's failure no longer says anything
    ask({ type }, 3000)
      .then((r) => {
        if (!r?.ok) throw new Error('This page did not give the address of its org, so the report did not open. Open it from the extension icon on a Salesforce page.');
      })
      .catch((e) => {
        const line = errorLine(e.message);
        line.classList.add('foot-error');
        drop(); // one line, however often it was clicked
        b.parentElement.append(line); // below the links, not between them
      });
  }

  // ---------- "Report a problem": copy a report to send to whoever shared the extension ----------
  let lastPayload = null;

  async function reportProblem(b) {
    const p = lastPayload || {};
    const h = p.hints || {};
    let recent = '';
    try {
      recent = (await ask({ type: 'sftl:getLog', limit: 15 }, 3000))?.text || '';
    } catch {}
    const lines = [
      `Looked up: "${p.text || ''}"`,
      `Page: ${location.host}${location.pathname}`,
      p.state === 'error' ? null : `Translate into: ${targetLang || '(choose on the page)'} · viewing ${p.language?.user || '?'} · org default ${p.language?.orgDefault || '?'}`,
      p.state === 'error' ? null : `Objects searched: ${(p.contextObjects || []).join(', ') || 'none'}${p.orgIndex?.at ? ` · org-wide data read ${new Date(p.orgIndex.at).toISOString()}` : ''}`,
      `Clicked element: ${(h.tags || []).filter((t) => t.includes('-')).slice(0, 6).join(' > ') || '(none)'}`,
      h.selectionNames?.length ? `Page metadata: ${h.selectionNames.join(', ')}` : null,
      h.componentIds?.length ? `Lightning components: ${h.componentIds.slice(0, 3).join(', ')}` : null,
      p.areas?.length ? `Areas: ${p.areas.join(', ')}` : null,
      p.state === 'error' ? `Error shown: ${p.message}` : null,
      '',
      'Results shown:',
      ...(p.results || []).map((r, i) => `  ${i + 1}. ${r.confidence} | ${r.source} | ${r.title}`),
      ...(p.overflow || []).map((k) => `  (${k.total - k.cards.length} of ${k.total} ${k.kind} shown; the other ${k.cards.length} behind "Show the other ${k.cards.length}")`),
      p.more?.length ? `  (+${p.more.length} similar texts behind the "Show similar" button)` : null,
      ...(p.warnings || []).map((w) => `Warning: ${w}`),
      '',
      `Extension version: ${chrome.runtime.getManifest?.().version || '?'}`,
      '',
      recent,
    ].filter((x) => x !== null);
    const report = lines.join('\n');
    let copied = false;
    try {
      await navigator.clipboard.writeText(report);
      copied = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = report;
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      ta.remove();
    }
    // No web page is opened: the person who got the extension as a zip has no access to the repository,
    // and the looked-up text can be record data, so it never goes into a URL.
    logEvent('info', 'panel', 'Copied a problem report', { text: p.text, copied });
    const note = copied
      ? 'Report copied. Paste it (Ctrl+V) into an email or chat to the person who sent you the extension, and add a sentence about what was wrong. Screenshots: Win+Shift+S, then Ctrl+V.'
      : 'Could not copy the report. Open Test log → Copy all, then paste it into an email or chat to the person who sent you the extension.';
    b.parentElement.querySelector('.report-note')?.remove();
    b.parentElement.append(el('div', 'muted report-note', note));
    announce(note);
  }

  function showCardError(fromEl, message) {
    const actions = fromEl.closest('.actions');
    actions?.parentElement.querySelector('.card-error')?.remove();
    actions?.after(el('div', 'error card-error', message));
    announce(message);
  }

  function closeButton(onClick) {
    const b = button('×', 'icon', 'Close', onClick);
    b.setAttribute('aria-label', 'Close');
    return b;
  }

  function button(text, cls, title, onClick) {
    const b = el('button', cls, text);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', onClick);
    return b;
  }

  // The panel's font, once per page. Chrome ignores @font-face inside a shadow root, so the page's font list gets it,
  // under a name of our own. Until it is there, and if it fails, the computer's font shows.
  let fontsAsked = false;
  function loadFonts() {
    if (fontsAsked) return;
    fontsAsked = true;
    ask({ type: 'sftl:fonts' })
      .then(({ fonts = [] }) => {
        for (const { weight, data } of fonts) {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          document.fonts.add(new FontFace('SFTL Plex Sans', bytes, { weight }));
        }
      })
      .catch(() => {});
  }

  function style() {
    const s = document.createElement('style');
    s.textContent = `
      :host { all: initial; }
      /* Salesforce Capability Pack's light colors and our orange --accent (theme.css), the orange of the "Update this" arrow: the panel stays light, as Salesforce pages are. */
      .panel { --bg: #f6f3ec; --panel: #fffdf8; --raised: #efeadf; --text: #1f1b16; --muted: #5f574b; --line: rgba(31,27,22,.14); --edge: rgba(31,27,22,.35);
        --accent: #ff9a3c; --accent-text: #3a1d00; --link: #2f4a74; --risk: #9b2c2c; --good: #3f6b3a; --good-bg: #e9efe1; --warn: #a4461a; --warn-bg: #fbece0; }
      /* 400px wide, less in a window narrower than 432px (or zoomed in), so the left edge stays on screen (issue #187). */
      .panel { width: 400px; max-width: calc(100vw - 32px); max-height: calc(100vh - 96px); overflow: auto; background: var(--bg); color: var(--text); color-scheme: light;
        border: 1px solid var(--edge); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.18);
        font: 13px/1.4 "SFTL Plex Sans", system-ui, "Segoe UI", Arial, sans-serif; padding: 12px; box-sizing: border-box; }
      .panel :focus-visible { outline: 2px solid var(--text); outline-offset: 1px; }
      .panel:focus-visible { outline: 2px solid var(--text); outline-offset: -3px; }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      .head { display: flex; justify-content: space-between; align-items: center; }
      .title { font-weight: 700; font-size: 15px; }
      .query { margin: 6px 0; font-style: italic; word-break: break-word; }
      .muted { color: var(--muted); font-size: 12px; margin: 2px 0; word-break: break-word; }
      .error { color: var(--risk); margin-top: 8px; word-break: break-word; }
      .warn { color: var(--warn); background: var(--warn-bg); border-radius: 4px; padding: 4px 6px; font-size: 12px; margin-top: 6px; overflow-wrap: anywhere; }
      .list { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
      .card { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; }
      .card-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
      .card-title { font-weight: 600; margin-top: 4px; word-break: break-word; }
      .badge { font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 10px; color: var(--panel); }
      .b-label { background: #3b5b8c; } .b-rename { background: var(--good); } .b-workbench { background: #6a4a80; }
      .b-none { background: #6f6659; } .b-override { background: #8c3f6a; } .b-data { background: #2c686b; } .b-context { background: #8f5a00; }
      .conf { font-size: 11px; color: var(--muted); } .conf.exact { color: var(--good); font-weight: 600; }
      .card-confirmed { border: 2px solid var(--good); background: var(--good-bg); box-shadow: 0 0 0 3px rgba(63,107,58,.15); }
      .conf.confirmed { font-size: 12px; font-weight: 700; color: var(--panel); background: var(--good); padding: 2px 8px; border-radius: 10px; }
      .conf.confirmed::before { content: '\\2713  '; }
      .card-confirmed-none { border: 2px solid var(--warn); background: var(--warn-bg); box-shadow: 0 0 0 3px rgba(164,70,26,.15); }
      .conf.confirmed-none { font-size: 12px; font-weight: 700; color: var(--panel); background: #6f6659; padding: 2px 8px; border-radius: 10px; }
      .steps { margin: 6px 0 4px 18px; padding: 0; } .steps li { margin: 1px 0; }
      .notes { margin: 4px 0 0 16px; padding: 0; color: var(--muted); font-size: 12px; word-break: break-word; }
      .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
      .btn { background: var(--accent); color: var(--accent-text); border: 0; border-radius: 4px; padding: 4px 10px; font: inherit; font-size: 12px;
        cursor: pointer; text-decoration: none; max-width: 100%; overflow-wrap: anywhere; text-align: left; }
      .place { display: contents; }
      .no-access { flex-basis: 100%; }
      .no-access .warn { margin: 0 0 6px; }
      .btn.secondary { background: var(--panel); color: var(--text); border: 1px solid var(--edge); }
      .icon { background: none; border: 0; font-size: 20px; cursor: pointer; color: var(--muted); line-height: 1; }
      .lang { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; margin: 4px 0; }
      .lang-select { background: var(--panel); color: var(--text); border: 1px solid var(--edge); border-radius: 4px; font: inherit; font-size: 12px; padding: 2px; max-width: min(240px, 100%); min-width: 0; }
      .foot { margin-top: 8px; text-align: right; }
      .link { background: none; border: 0; color: var(--link); cursor: pointer; font: inherit; font-size: 12px; padding: 0; }
      .rest { margin-top: 4px; } .rest .link { padding: 4px 0; text-align: left; }
      .editor { margin-top: 8px; border-top: 1px solid var(--line); padding-top: 6px; display: flex; flex-direction: column; gap: 8px; }
      .edit-head { display: flex; justify-content: space-between; gap: 6px; }
      .edit-lang { font-weight: 600; }
      .edit-text { width: 100%; box-sizing: border-box; font: inherit; font-size: 12px; padding: 4px; background: var(--panel); color: var(--text); border: 1px solid var(--edge); border-radius: 4px; resize: vertical; margin-top: 2px; }
      .edit-count { margin-left: auto; align-self: center; }
      .edit-count.over { color: var(--risk); font-weight: 600; }
      .my-lang { margin: 2px 0 4px; }
      .my-lang .actions { margin-top: 0; }
      .btn:disabled { opacity: .45; cursor: default; }
      .ok { color: var(--good); font-size: 12px; margin: 2px 0; word-break: break-word; }
      .check-start { margin: 4px 0; }
      .summary { font-size: 12px; font-weight: 600; color: var(--warn); margin: 4px 0; }
      .bar { height: 6px; background: var(--line); border-radius: 3px; overflow: hidden; margin: 6px 0; }
      .bar-fill { height: 100%; background: var(--accent); }
      .row { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 6px 8px; }
      .row-admin, .row-missing { border-left: 4px solid var(--warn); }
      .row-nomatch, .row-error { border-left: 4px solid var(--edge); }
      .row-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; }
      .row-text { font-weight: 600; word-break: break-word; }
      .row .card { margin-top: 6px; }
      .status { font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 10px; white-space: nowrap; }
      .s-admin, .s-missing { background: var(--warn-bg); color: var(--warn); }
      .s-nomatch, .s-error, .s-salesforce { background: var(--raised); color: var(--muted); }
      .s-ok { background: var(--good-bg); color: var(--good); }
    `;
    return s;
  }

  // ---------- auto-fill after "Go to translation" ----------
  // background.js stores a pending target for the new tab. The Setup page loads in an
  // iframe; when that frame's page matches, pick the dropdowns and highlight the row.
  // Nothing is ever saved: the user types the translation and clicks Save.

  // A standard object's rename page, and a custom object's (one page, no Step 2).
  const RENAME_EDIT_PAGES = /^\/(_ui\/common\/i18n\/RenameTabStageManager|_ui\/core\/i18n\/entity\/RenameEntityUi\/e)/;
  const AUTOFILL_PAGES = /^\/(chatbots\/botBuilder\.app|i18n\/(TranslationWorkbench|LabelWorkbenchOverride)\.apexp|_ui\/common\/i18n\/RenameTabStageManager|_ui\/core\/i18n\/entity\/RenameEntityUi\/e|ui\/setup\/RenameTabPage|01j\w*\/e|lightning\/r\/)/;
  if (AUTOFILL_PAGES.test(location.pathname)) {
    chrome.runtime.sendMessage({ type: 'sftl:pending' }, (p) => {
      if (chrome.runtime.lastError || !p) return;
      logEvent('info', 'auto-fill', `Started ${p.page}${p.componentLabel ? ' / ' + p.componentLabel : ''}${p.object ? ' / ' + p.object : ''}`, {
        lang: p.lang, rows: p.rows, package: p.package, hidden: document.hidden,
      });
      let hiddenDuringRun = document.hidden;
      const onVis = () => document.hidden && (hiddenDuringRun = true);
      document.addEventListener('visibilitychange', onVis);
      const attempt = () => runAutofill(p);
      attempt()
        .catch(async (e) => {
          // You switched tabs while it ran: wait until you are back, then try once more.
          if (!hiddenDuringRun) throw e;
          logEvent('warn', 'auto-fill', `Failed while the tab was in the background (${e.message}). Retrying when you return.`);
          await whenVisible();
          return attempt();
        })
        .catch((e) => {
          toast(`Auto-fill stopped: ${e.message}`, true, false);
          logEvent('error', 'auto-fill', `Stopped: ${e.message}`, { page: p.page, component: p.componentLabel, object: p.object, rows: p.rows, lang: p.lang }, e.stack);
          finish();
        })
        .finally(() => document.removeEventListener('visibilitychange', onVis));
    });
  }

  // Read lastError in every callback so Chrome does not list "Unchecked runtime.lastError" under Errors.
  const quietSend = (msg) =>
    new Promise((res) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => res(chrome.runtime.lastError ? null : r));
      } catch {
        res(null);
      }
    });
  const patch = (obj) => quietSend({ type: 'sftl:pendingUpdate', patch: obj });
  const finish = () => quietSend({ type: 'sftl:pendingUpdate', done: true });
  const norm = (s) => String(s ?? '').replace(/[\s ]+/g, ' ').trim().replace(/^\*\s*/, '').toLowerCase();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Salesforce let this user open the screen but not translate on it, or refused the page (issue #181). */
  function refused(p, said) {
    toast(refusedText(p.package ? 'override' : p.page, p.lang, p.orgDefault, said), true);
    return finish();
  }

  async function runAutofill(p) {
    const path = location.pathname;
    // "Insufficient Privileges" in any language: its help link names it (dev org, Dec 2026).
    if (document.querySelector('a[href*="insufficient_privileges"]')) return refused(p, document.getElementById('errorTitle')?.textContent.trim());
    if (p.page === 'workbench' && /^\/i18n\/(TranslationWorkbench|LabelWorkbenchOverride)/.test(path)) return fillWorkbench(p);
    if (p.page === 'botTranslations' && path === '/chatbots/botBuilder.app' && window.top === window) return fillBotTranslations(p);
    if (p.page === 'dataTranslation' && path.startsWith('/lightning/r/') && window.top === window) return fillDataTranslation(p);
    if (p.page === 'labelNew' && path.startsWith('/01j/e')) return fillLabelNew(p);
    if (p.page === 'labelEdit' && /^\/01j\w+\/e/.test(path)) return fillLabelEdit();
    if (p.page === 'renameHome' && path.startsWith('/ui/setup/RenameTabPage')) return fillRenameHome(p);
    if (RENAME_EDIT_PAGES.test(path)) return fillRenameStage(p);
  }

  /**
   * Go to translation of a bot's text (#140), or a bot template's or bot block's (#145, same builder): the dialog's Dialog Translations tab is open (its address). Pick the
   * language in the builder's language list, then mark the row. The list shows the bot's languages, named in the
   * language you view Salesforce in; its first option is the primary language. The rows are the dialog's name, then
   * its messages in order (scratch org, Dec 2026). The row is found by its translation when it has one in that
   * language, else by its place; when the tab has another number of rows than the saved dialog, the toast says so.
   * Nothing is saved.
   */
  async function fillBotTranslations(p) {
    const tagOf = (e) => String(e?.tagName || '').toLowerCase();
    const all = (sel, root = document) => deepAll(sel, root);
    const shown = (e) => e.getClientRects().length > 0;
    const options = () => all('[role="option"]').filter(shown);
    const inside = (host, el) => {
      for (let x = el; x; x = x.parentNode || x.host) if (x === host) return true;
      return false;
    };
    // The language's names in the languages the page may use: its full name ("Portuguese (Brazil)") and, for
    // a regional code, its base name ("Portuguese"), tried only when no option has the full name.
    const names = (code, base) => {
      const out = [];
      for (const ui of [document.documentElement.lang, navigator.language, 'en']) {
        try {
          // The builder says "Spanish (Mexico)" (standard); Chrome's default says "Mexican Spanish" (dialect, issue #2).
          const tag = base ? code.split('_')[0] : code.replace('_', '-');
          for (const languageDisplay of ['standard', 'dialect']) out.push(new Intl.DisplayNames([ui || 'en'], { type: 'language', languageDisplay }).of(tag));
        } catch {
          // An unknown language code: its name is not known.
        }
      }
      return [...new Set(out.filter(Boolean).map(norm))];
    };
    const want = p.lang ? names(p.lang, false) : [];
    let langLabel = p.lang;
    try {
      langLabel = new Intl.DisplayNames([document.documentElement.lang || navigator.language || 'en'], { type: 'language', languageDisplay: 'standard' }).of(String(p.lang).replace('_', '-')) || p.lang;
    } catch {
      // An unknown language code: shown as the code.
    }
    const wantBase = p.lang ? names(p.lang, true) : [];
    // A bot template or bot block opens in the same builder (#145); the toasts name what is open.
    const what = { template: 'bot template', block: 'bot block' }[p.kind] || 'bot';
    // The page menu (Dialogs) and the view mode (Detail) are comboboxes too; a one-language template has no other.
    await waitFor(() => all('lightning-combobox').length > 0, 30000).catch(() => null);
    await quiet(1000, 15000);
    // Not the exact language: "Spanish" for es_MX, or "Spanish (Mexico)" for es. Said in the toast (issue #2).
    let near = null;
    const pickOption = (opts) => {
      const exact = opts.find((o) => want.includes(norm(o.textContent)));
      if (exact) return exact;
      const hit = opts.find((o) => wantBase.some((n) => norm(o.textContent) === n || norm(o.textContent).startsWith(`${n} `)));
      near = hit ? String(hit.textContent).trim() : null;
      return hit;
    };
    let picked = false;
    let primaryOnly = false;
    if (want.length) {
      for (const box of all('lightning-combobox')) {
        const btn = all('[role="combobox"], button, input', box.shadowRoot || box)[0] || all('[role="combobox"], button, input', box)[0];
        if (!btn || norm(btn.textContent || btn.value).match(/^(detail|dialogs)$/)) continue;
        // Opened even when it shows the language already: its first option tells the primary language.
        btn.click();
        await sleep(600);
        const opts = options().filter((o) => inside(box, o));
        const hit = pickOption(opts);
        if (hit) {
          // The first option is the primary language: there is nothing to translate in it.
          if (opts[0] === hit) {
            primaryOnly = true;
            btn.click();
          } else {
            hit.click();
            picked = true;
          }
          break;
        }
        btn.click();
        await sleep(300);
      }
    }
    if (primaryOnly) {
      toast(`${langLabel} is the primary language of this ${what}: change the text itself on the Dialog Details tab.`, true);
      return finish();
    }
    // The tab is the address; a language change can move the builder back to Dialog Details.
    const translationsTab = () => all('a[role="tab"], [role="tab"]').filter(shown).find((t) => /translations/i.test(t.getAttribute('data-tab-value') || t.id || '') || /translation/i.test(t.textContent));
    if (!/\/dialogs\/translations/.test(location.hash)) translationsTab()?.click();
    // With one language there is no language list and no Dialog Translations tab (a new template or block, #145).
    // Its address still opens an empty grid (with a Compare to Language list), so the visible tab is the sign.
    if (p.kind && p.kind !== 'bot' && !picked && !translationsTab()) {
      toast(`This ${what} has one language, so it has no Dialog Translations tab yet. Add the language you translate into in the builder's Overview → Conversation Languages, then click Go to translation again.`, true);
      return finish();
    }
    // The grid's rows: cells named by their column (td[data-label]), outside the dialog list (table.slds-tree,
    // tr.row-is-dialog), whose rows carry column names too.
    const rows = () =>
      all('tbody tr').filter((r) => shown(r) && !r.closest('table.slds-tree') && !/\brow-is-dialog\b/.test(r.className) && [...r.cells].some((c) => c.getAttribute('data-label')));
    await waitFor(() => rows().length > 0, 15000).catch(() => null);
    await quiet(800, 8000);
    const list = rows();
    const textCells = (r) => [...r.cells].filter((c) => c.getAttribute('data-label'));
    const langCell = (r) => textCells(r).pop();
    // A cell's text is in the shadow root of its cell factory (textContent is empty, issue #2), followed by its
    // Edit button's hidden text ("Edit Spanish"), which is left out.
    const cellText = (c) => {
      if (!c) return '';
      const skip = new Set(all('.slds-assistive-text, button', c).map((e) => norm(e.textContent)).filter(Boolean));
      return norm(String(c.innerText || c.textContent || '').split('\n').filter((l) => !skip.has(norm(l))).join(' '));
    };
    // Its translation names the row for sure, else its text in the primary language when one row alone has it;
    // else its place, checked against the saved dialog's row count (a Question's retries and choices are rows
    // the saved dialog does not count).
    const byTranslation = p.translation ? list.find((r) => cellText(langCell(r)) === norm(p.translation)) : null;
    const sameMaster = p.text ? list.filter((r) => textCells(r).slice(0, -1).some((c) => cellText(c) === norm(p.text))) : [];
    const byText = byTranslation || (sameMaster.length === 1 ? sameMaster[0] : null);
    const row = byText || list[p.rowIndex] || null;
    const warnings = [];
    if (!byText && row && p.rowCount && list.length !== p.rowCount) {
      warnings.push(`This tab shows ${list.length} rows and the saved dialog has ${p.rowCount}: the row is marked by its place, so compare its Dialog Step Type and text before you type.`);
    }
    if (picked && near) warnings.push(`${langLabel} is not a language of this ${what}: "${near}" is picked, check that it is the one you want.`);
    if (!picked) warnings.push(p.lang ? `${langLabel} is not a language of this ${what}: add it in the builder's Overview → ${p.kind === 'bot' || !p.kind ? 'Languages' : 'Conversation Languages'}, or pick another in the language list.` : 'Pick the language you translate into in the language list.');
    if (row) {
      mark(row, false, true);
      const cell = langCell(row);
      if (cell) pointAt(cell);
      toast(`Found the ${p.rowType === 'Dialog' ? 'dialog name' : 'message'} "${String(p.text || '').slice(0, 60)}" (marked). Double-click its translation cell, type the translation, then Save.${warnings.length ? ' ' + warnings.join(' ') : ''}`, warnings.length > 0);
    } else {
      toast(`The Dialog Translations tab is open, but row ${p.rowIndex + 1} is not there. Find "${String(p.text || '').slice(0, 60)}" yourself. ${warnings.join(' ')}`, true);
    }
    finish();
  }

  async function fillLabelNew(p) {
    const sel = await waitFor(() => document.getElementById('Language'), 8000);
    const ok = !!p.lang && setSelect(sel, [p.lang]);
    if (ok) sel.dispatchEvent(new Event('change', { bubbles: true }));
    pointAtLabelText();
    if (!p.lang) toast('Pick the Language, type the translation, then Save.');
    else toast(ok ? `Language set to ${p.lang}. Type the translation, then Save.` : `${p.lang} is not an active language here. Pick one, then Save.`, !ok);
    finish();
  }

  /** An existing translation: its language is fixed, only the text can change. */
  async function fillLabelEdit() {
    const value = await waitFor(() => document.getElementById('Value'), 8000).catch(() => null);
    pointAtLabelText();
    // No box: Salesforce does not let this user edit this translation.
    toast(value ? 'Change the translation, then Save.' : 'This page has no Translation Text box, so the translation cannot be changed here.', !value);
    finish();
  }

  function pointAtLabelText() {
    const value = document.getElementById('Value');
    if (!value) return;
    pointAt(value);
    focusInput(value);
  }

  async function fillRenameHome(p) {
    const sel = document.getElementById('l');
    if (sel && p.lang && sel.value !== p.lang) {
      if (p.langTried || ![...sel.options].some((o) => o.value === p.lang)) {
        toast(`Language ${p.lang} is not available on this page. Pick it manually.`, true);
        return finish();
      }
      await patch({ langTried: true });
      sel.value = p.lang;
      sel.dispatchEvent(new Event('change', { bubbles: true })); // page reloads in the new language
      return;
    }
    const want = norm(p.tabLabel);
    // The Edit link by its address: its text is in the language viewed ("Modifier" in French, dev org, Dec 2026).
    const link = [...document.querySelectorAll('a[href*="RenameEntityUi/e"], a[href*="RenameEntityUi%2Fe"], a[href*="RenameTabStageManager"]')]
      .find((a) => [...(a.closest('tr')?.cells || [])].some((c) => norm(c.innerText) === want));
    const href = decodeURIComponent(link?.getAttribute('href') || '');
    // A custom object's row (dev org, Nov 2026): Edit opens /_ui/core/i18n/entity/RenameEntityUi/e?id=01I…&Language=…
    // Inside Lightning the href is javascript:srcUp('…'), so take the path out of it.
    const entityPath = /(\/_ui\/core\/i18n\/entity\/RenameEntityUi\/e\?[^'"\s)]+)/.exec(href)?.[1];
    if (entityPath) {
      await patch({ page: 'renameStage' });
      const url = new URL(entityPath, location.origin);
      url.searchParams.set('Language', p.lang);
      if (new URLSearchParams(location.search).has('isdtp')) url.searchParams.set('isdtp', 'p1');
      location.href = url.href;
      return;
    }
    const id = /RenameTabStageManager\?id=([^&']+)/.exec(href)?.[1];
    // A language this user cannot rename in: the list has no Edit link on any row (dev org, Dec 2026).
    if (!id && !document.querySelector('a[href*="RenameEntityUi"], a[href*="RenameTabStageManager"]')) return refused(p);
    if (!id) {
      toast(`Could not find the "${p.tabLabel}" row. Custom objects only show in a non-default language.`, true);
      return finish();
    }
    await patch({ page: 'renameStage' });
    location.href = `/_ui/common/i18n/RenameTabStageManager?id=${encodeURIComponent(id)}&l=${encodeURIComponent(p.lang)}&setupid=RenameTab&isdtp=p1`;
  }

  async function fillRenameStage(p) {
    const stage = document.querySelector('input[name=currentStage]')?.value;
    if (p.recordName) {
      // A custom object's Name field: "Record Name" on the object's own page, above the name cases. Found by
      // its row label, else by its current value (the label may be in the page's language).
      const rowLabel = (i) => i.closest('tr')?.cells[0]?.innerText || document.querySelector(`label[for="${i.id}"]`)?.innerText || '';
      const inputs = [...document.querySelectorAll('input[type=text]')];
      const input =
        document.getElementById('entity_namefield') ||
        inputs.find((i) => /record name/i.test(rowLabel(i))) ||
        (p.recordNameLabel ? inputs.find((i) => norm(i.value) === norm(p.recordNameLabel)) : null);
      if (input) {
        pointAt(input);
        focusInput(input);
      }
      toast(input ? 'Change the Record Name (marked), then Save.' : 'Change the Record Name field on this page, then Save.', !input);
      return finish();
    }
    if (!p.fieldLabel) {
      // Step 1 inputs (checked live, Nov 2026): val___0 Singular, val___1 Plural. The page header can have its
      // own text inputs (search), so never take "the first input".
      const byLabel = (re) => [...document.querySelectorAll('input[type=text]')].find((i) => re.test(document.querySelector(`label[for="${i.id}"]`)?.innerText || ''));
      // German (checked live, a3-13): one input per case, val___0-n / val___1-n (nominative) / -a / -g / -d.
      const byId = (i) => document.getElementById(`val___${i}`) || document.getElementById(`val___${i}-n`);
      const input = p.plural ? byId(1) || byLabel(/plural/i) : byId(0) || byLabel(/singular/i);
      if (input) {
        const typed = typeIn(input, p.value);
        pointAt(input);
        focusInput(input);
        if (typed) {
          toast(`Your text is in the ${p.plural ? 'Plural' : 'Singular'} name (marked). Fill in the other name, check the gender and other choices, then Save.`);
          return finish();
        }
      }
      toast(`Change the ${p.plural ? 'Plural' : 'Singular'} name${input ? ' (marked)' : ''}, then Save.`);
      return finish();
    }
    if (stage === '0') {
      if (p.nextClicked) {
        toast('Could not open Step 2. Click Next yourself.', true);
        return finish();
      }
      await patch({ nextClicked: true });
      document.querySelector('input[name=goNext]')?.click(); // moves to Step 2, saves nothing
      return;
    }
    const inputs = [...document.querySelectorAll('input[type=text]')];
    // Row = <th>Salesforce's own name</th><td><input value="current translation"></td>…gender options.
    const rowName = (i) => i.closest('tr')?.cells[0]?.innerText?.trim() || '';
    const rows = inputs.map((i) => ({ id: i.id, cell: rowName(i), value: i.value }));
    const input = inputs[globalThis.sftlRenameRow.find(rows, p.candidates?.length ? p.candidates : [p.fieldLabel, p.fieldName], p.fieldLabel)] || null;
    if (!input) {
      toast(`Could not find the "${p.fieldLabel}" field on Step 2. Look for it in the list.`, true);
      return finish();
    }
    const typed = typeIn(input, p.value);
    pointAt(input);
    focusInput(input);
    toast(typed ? `Your text is in "${rowName(input) || p.fieldLabel}" (marked). Check its gender and other choices, then Save.` : `Found "${rowName(input) || p.fieldLabel}" (marked). Change it, then Save.`);
    finish();
  }

  /** Types `value` (text from the panel or the report, issue #32) into a Rename Tabs box. Nothing is saved. */
  function typeIn(input, value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    input.value = value.trim().slice(0, input.maxLength > 0 ? input.maxLength : 80);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  /**
   * Focus and select an input, and again after the classic page's own onload focus (setFocusOnLoad
   * moves focus to the first input, e.g. "Action Visibility", after this script ran). Stops once the
   * user has moved focus somewhere else themselves.
   */
  function focusInput(input) {
    const go = () => {
      input.focus();
      input.select?.();
    };
    go();
    let userActed = false;
    const acted = () => (userActed = true);
    document.addEventListener('mousedown', acted, { once: true, capture: true });
    document.addEventListener('keydown', acted, { once: true, capture: true });
    const again = () => !userActed && document.activeElement !== input && go();
    for (const ms of [400, 1200, 2500]) setTimeout(again, ms);
    if (document.readyState !== 'complete') window.addEventListener('load', () => setTimeout(again, 100), { once: true });
  }

  // Translate page components shown as a tree (WB_COMPONENT values in locator.js).
  const TREE_COMPONENTS = new Set(['PicklistMaster', 'SharedPicklistDefinition', 'LayoutSection']);

  async function fillWorkbench(p) {
    const q = (sfx) => document.querySelector(`select[id$="${sfx}"]`);
    await waitFor(() => q('setupEntSelect'), 10000);
    // A list changed before the page has loaded and built its grid is lost: the page kept its first component
    // (Action) while the list showed Field Set (dev org, French, Dec 2026, issue #18). This script starts at
    // document_idle, which can be earlier. Both pages open on Action, whose grid shows within a second (dev org).
    await waitFor(() => document.readyState === 'complete' && document.querySelector('.x-grid3-hd-row'), 5000).catch(() => null);
    await quiet();
    const warnings = [];

    // Override page only: package options look like "acme:Acme App" (namespace:Package Name)
    if (p.package) {
      const pk = q('packageSelect');
      const matches = pk ? [...pk.options].filter((o) => o.value.split(':')[0].toLowerCase() === p.package.toLowerCase()) : [];
      const opt = matches[0];
      if (!opt) throw new Error(`Package "${p.package}" is not listed on the Override page.`);
      // Two packages can share one namespace (seen live).
      if (matches.length > 1) warnings.push(`${matches.length} packages use "${p.package}". Picked "${opt.text.trim()}"; if the row is missing, pick the other one.`);
      if (pk.value !== opt.value) {
        pk.value = opt.value;
        await sendChange(pk);
      }
    }

    const langSet = !!p.lang && (await choose(q, 'langSelect', [p.lang]));
    if (p.lang && !langSet) {
      warnings.push(`You are not a translator for ${p.lang}. Add it in Translation Language Settings, or pick another language.`);
    }
    // "Contact your administrator for privileges to translate in this language", or "… to modify overrides".
    const denied = document.querySelector('.message.errorM4 .messageText')?.innerText.trim();
    if (denied && (p.package || langSet)) return refused(p, denied);
    // No language was picked: the page opened on one this user cannot translate. The rest is still filled in.
    if (denied && !p.lang) warnings.push('Pick a language you can translate into.');
    const objectListBefore = q('assocEntSelect');
    const componentBefore = q('setupEntSelect')?.value;
    if (!(await choose(q, 'setupEntSelect', [p.component], [p.componentLabel]))) {
      throw new Error(`Setup Component "${p.componentLabel}" is not in this org's list.`);
    }
    // The new component's Object list replaces the old one about 0.6 s after the change (dev org, Dec 2026, issue
    // #18), sometimes after quiet() is done: the old list (Action: Global, Widget) was then picked from, and the page
    // said the object was not listed. Wait until the list is replaced.
    if (objectListBefore && q('setupEntSelect')?.value !== componentBefore) await waitFor(() => q('assocEntSelect') !== objectListBefore, 8000).catch(() => null);
    // Custom Report Type (#138): a second list picks the report type itself, a column or a layout section.
    if (p.crtEntity) {
      await waitFor(() => q('crtEntSelect'), 5000).catch(() => null);
      if (!(await choose(q, 'crtEntSelect', [p.crtEntity]))) warnings.push(`Pick "${p.crtEntityLabel || 'Custom Report Type'}" in the second list.`);
    }
    // Messaging Component (#140): a second list picks the component (option value: its 1md Id), a third its name
    // or its Constant Values.
    if (p.messageDefPart) {
      await waitFor(() => q('messageDefSelect'), 5000).catch(() => null);
      if (!(await choose(q, 'messageDefSelect', [p.messageDef].filter(Boolean), [p.messageDefLabel]))) warnings.push(`Pick "${p.messageDefLabel}" in the Messaging Component list.`);
      await waitFor(() => q('messageDefCompSelect'), 5000).catch(() => null);
      if (!(await choose(q, 'messageDefCompSelect', [p.messageDefPart]))) warnings.push('Pick the part in the list after the messaging component.');
    }
    // Flow lists that could not be set: the row search below has nothing to find, so the toast says so.
    let flowStop = null;
    if (p.flow) {
      const f = await fillFlowFilters(q, p.flow);
      if (f.left.length) {
        flowStop = f;
        warnings.push(`Pick ${f.left.join(', ')} yourself.`);
      }
    }
    let objectListed = false;
    if (p.object) {
      // Wait for the object itself: Apex Sharing Reason can list one object only, and waiting for a second option
      // took 8 s (issue #56).
      await waitFor(() => findOption(q('assocEntSelect'), [p.object], [p.objectLabel]), 8000).catch(() => null);
      objectListed = await choose(q, 'assocEntSelect', [p.object], [p.objectLabel]);
      if (!objectListed) {
        warnings.push(`Object "${p.objectLabel || p.object}" is not listed for ${p.componentLabel}.`);
      }
    }
    // Action: a "Quick Action Selection" list appears after the object (checked live, Nov 2026). Its option values
    // are 09D Ids that do not equal the Tooling QuickActionDefinition Ids, and labels can repeat
    // (the same label twice), so pick by label and say when there is more than one.
    // Right after the object changes the list can still hold the previous object's actions while the grid already
    // shows this object's (dev org, Nov 2026), so a missing action is said only when its row is not found either.
    let noAction = null;
    if (p.component === 'QuickActionDefinition' && p.rows?.[0]) {
      const qa = await waitFor(() => q('quickActionSelect'), 5000).catch(() => null);
      if (qa) {
        const want = norm(p.rows[0]);
        const opts = [...qa.options].filter((o) => norm(o.text) === want);
        if (!opts.length) noAction = `Action "${p.rows[0]}" is not in the Quick Action Selection list for ${p.objectLabel || 'this object'}.`;
        else {
          if (!opts.some((o) => o.value === qa.value)) {
            qa.value = opts[0].value;
            await sendChange(qa);
          }
          if (opts.length > 1) warnings.push(`${opts.length} actions are named "${p.rows[0]}". Picked the first in Quick Action Selection; the other is in the same list.`);
        }
      }
    }
    if (p.aspect) {
      await waitFor(() => q('aspectSelect') && !q('aspectSelect').disabled, 5000).catch(() => null);
      await choose(q, 'aspectSelect', [p.aspect]);
    }
    // The page can load the previous session's language and aspect after they were set (dev org, a new browser
    // profile: the grid showed another language's report descriptions, #138). Set them again if a list changed.
    // The Object list counts too: set again after the component list changed, it falls back to its first option
    // ("Activité" for a Widget field in French, issue #2).
    const objectSet = () => {
      if (!p.object || !objectListed) return true; // not in the list: already said, nothing to wait for
      const sel = q('assocEntSelect');
      const o = sel?.selectedOptions?.[0];
      return !sel || sel.value === p.object || (!!o && !!p.objectLabel && norm(o.text) === norm(p.objectLabel));
    };
    const filtersShown = () => (!langSet || q('langSelect')?.value === p.lang) && q('setupEntSelect')?.value === p.component && objectSet() && (!p.aspect || !q('aspectSelect') || q('aspectSelect').value === p.aspect);
    for (let i = 0; i < 2 && !filtersShown(); i++) {
      await quiet();
      if (langSet) await choose(q, 'langSelect', [p.lang]);
      await choose(q, 'setupEntSelect', [p.component], [p.componentLabel]);
      if (p.crtEntity) await choose(q, 'crtEntSelect', [p.crtEntity]);
      if (p.messageDefPart) {
        await choose(q, 'messageDefSelect', [p.messageDef].filter(Boolean), [p.messageDefLabel]);
        await choose(q, 'messageDefCompSelect', [p.messageDefPart]);
      }
      if (p.object && !objectSet()) {
        await waitFor(() => findOption(q('assocEntSelect'), [p.object], [p.objectLabel]), 5000).catch(() => null);
        await choose(q, 'assocEntSelect', [p.object], [p.objectLabel]);
      }
      if (p.aspect) await choose(q, 'aspectSelect', [p.aspect]);
    }

    // Most components show a grid; Picklist Value, Global Value Set and Layout Section show a tree. Known by
    // the component: the page can still show the previous session's grid or tree for a moment (B-15).
    const treeComponent = TREE_COMPONENTS.has(p.component);
    await waitFor(() => document.querySelector(treeComponent ? 'li.x-tree-node' : '.x-grid3-row, li.x-tree-node'), 10000).catch(() => null);
    const isTree = treeComponent || (!!document.querySelector('li.x-tree-node') && !document.querySelector('.x-grid3-row'));
    // A tree that is still loading, or about to be replaced by the target's tree, is searched again until
    // the row is found or 15 s have passed (B-04, B-05, B-14: "not found" while the node was loading).
    const busy = () => !!document.querySelector('.x-tree-node-loading, .x-mask-loading');
    // A tree hit counts only while the Object list shows the target object: a section like "System
    // Information" is in every object's layouts, so a hit in the previous object's tree is not the row.
    const objectShown = () => {
      if (!p.object) return true;
      const sel = q('assocEntSelect');
      const o = sel?.selectedOptions?.[0];
      return !!sel && (sel.value === p.object || (!!o && !!p.objectLabel && norm(o.text) === norm(p.objectLabel)));
    };
    const untilFound = (fn) => globalThis.sftlWait.untilFound(fn, { busy, ready: objectShown });
    let row = null;
    if (p.rows?.length && isTree && !p.parent) {
      // Layout Section (layout → sections): one section name can sit in several layouts.
      const hits = await untilFound((last) => findInEveryNode(p.rows, last));
      row = hits[0]?.row || null;
      if (hits.length > 1) warnings.push(`Also in: ${hits.slice(1).map((h) => h.place).join(', ')}. Each layout has its own copy, so translate each one.`);
    } else if (p.rows?.length && isTree) {
      // Remove of a layout section (issue #102): only the copy in that one layout, never another layout's.
      const onlyUnder = !!p.remove && p.component === 'LayoutSection';
      row = await untilFound((last) => findTreeRow(p.parents?.length ? p.parents : p.parent ? [p.parent] : [], p.rows, last, onlyUnder));
    } else if (p.rows?.length || p.rowId) {
      // By Id alone when the row text is not known (a report read failed in another language, #138).
      // By Id only while the lists show this row's filters: a stale grid holds the same Id under another aspect.
      const loaded = await waitFor(() => filtersShown() && !busy() && document.querySelector('.x-grid3-row'), 15000).then(() => quiet(), () => false);
      if (loaded === false && p.rowId) warnings.push('A list on this page changed on its own: check the language, object and aspect before you translate.');
      row = await findGridRow(p.rows, p.rowMatch === 'richText' ? richTextMatcher(p.rows) : null, p.rowWith || null, loaded === false ? null : p.rowId || null);
      // A one-page grid can still show the previous object's rows when it is searched: once more after it settles
      // (issue #2: 1 of 4 French runs missed "Account Widgets" with every list already right).
      const onePage = () => !document.querySelector('#nextBtn:not(.x-item-disabled), #prevBtn:not(.x-item-disabled)');
      if (!row && p.rows?.length && filtersShown() && onePage()) {
        await sleep(1500);
        await quiet();
        row = await findGridRow(p.rows, p.rowMatch === 'richText' ? richTextMatcher(p.rows) : null, p.rowWith || null, loaded === false ? null : p.rowId || null);
      }
      // A bucket field, formula or chart title has no Id to tell rows of the same text apart (#138).
      const sameText = row && !p.rowId && SAME_TEXT_COMPONENTS.has(p.component) ? sameTextRows(row) : 0;
      if (sameText > 1) warnings.push(`${sameText} rows on this page show this text: each belongs to another report, and other pages can have more. The first one is marked.`);
    }
    if (!row && noAction) warnings.push(noAction);
    const shown = (r) => {
      const t = (r.querySelector('.x-grid3-col-masterLabel, .x-tree-node-anchor')?.innerText || p.rows[0] || '').trim();
      return p.rowMatch === 'richText' ? p.rowLabel || t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : t;
    };
    if (row) {
      mark(row, false, true);
      // The edit box is not opened for you: one opened by a script closed on the next click, and the
      // text typed into it was lost with no warning (dev org B-07, B-09). A double-click opens a stable one.
      // Remove (issue #102): the steps to clear this one value; the panel tab reads it again when you go back.
      const todo = p.remove ? 'Double-click its translation cell, delete all the text, then click Save. Then go back to the panel tab.' : 'Double-click its translation cell, type the translation, then Save.';
      toast(`Found "${shown(row)}" (marked). ${todo}${warnings.length ? ' ' + warnings.join(' ') : ''}`, warnings.length > 0);
    } else if (flowStop) {
      // Not "Filters are set": some Flow lists are still to pick.
      const done = [langSet && 'Language', `Setup Component "${p.componentLabel}"`, ...flowStop.set].filter(Boolean);
      const rowName = p.rows?.length ? ` Then find the row "${p.rowLabel || p.rows[0]}".` : ' Then pick the row in the list.';
      toast(`Set: ${done.join(', ')}. ${warnings.join(' ')}${rowName}`, true);
    } else {
      const clear = p.remove ? ' To remove its translation: double-click the translation cell, delete all the text, then click Save.' : '';
      toast(`Filters are set. ${p.rows?.length ? `Row "${p.rowLabel || p.rows[0]}" was not found; scroll to it.` : 'Pick the row in the list.'}${clear} ${warnings.join(' ')}`, true);
    }
    finish();
  }

  /**
   * TW → Flow (dev org B-13, set by hand): Flow, then Flow Component "Screen Component", Screen (its label),
   * Screen Component (its API name), Aspect ("Description" for display text, "Label" for an input). A footer
   * button label: Flow Component "Screen Info", Flow Version, Aspect ("Next or Finish Button Label"…). Each
   * list reloads after the one before it. Their select ids were not seen, so each is found by an option
   * text that only that list has; a list set by an earlier step (or Language, Setup Component) is never
   * searched again, since a screen label can equal the flow label. Stops at the first list it cannot set.
   * Seen since (dev org, Dec 2026, issue #75): a Flow Type list comes first ("Screen Flow", "Autolaunched Flow"),
   * and the lists' ids end with flowTypeSelect, flowDefSelect, flowCompSelect, flowVersionSelect, flowScreenSelect
   * and flowScreenFieldSelect: each step looks in its own list first, else by option text as before.
   * Returns { set, left }: what each list is, set and left for the user.
   */
  async function fillFlowFilters(q, flow) {
    const steps = [
      flow.type && { what: `Flow Type "${flow.type}"`, texts: [flow.type], only: () => q('flowTypeSelect') },
      // Flow labels can repeat: its FlowDefinition Id (the option value, 15 characters) picks it first.
      { what: `Flow "${flow.label}"`, texts: [flow.label, flow.name], values: flow.id ? [flow.id, flow.id.slice(0, 15)] : [], only: () => q('flowDefSelect') },
      flow.component && { what: `Flow Component "${flow.component}"`, texts: [flow.component], only: () => q('flowCompSelect') },
      // Screen Info (a screen's footer button labels) has a Flow Version list that starts at version 1.
      flow.version != null && { what: `Flow Version "${flow.version}"`, texts: [String(flow.version)], only: () => q('flowVersionSelect') },
      // Version not read: the list stays at version 1, so it and the steps after it are left for the user.
      flow.component === 'Screen Info' && flow.version == null && { what: 'Flow Version (the newest one)', texts: [], left: true },
      flow.screen && { what: `Screen "${flow.screen}"`, texts: [flow.screen, flow.screenName], only: () => q('flowScreenSelect') },
      flow.screenComponent && { what: `Screen Component "${flow.screenComponent}"`, texts: [flow.screenComponent], only: () => q('flowScreenFieldSelect') },
      flow.aspect && { what: `Aspect "${flow.aspect}"`, texts: [flow.aspect], only: () => q('aspectSelect') },
    ].filter(Boolean);
    // Lists already used, by element and by id or name (a reload can replace the element with a new one).
    const used = new Set();
    const usedIds = new Set();
    const idOf = (sel) => sel.id || sel.name || '';
    const use = (sel) => {
      if (!sel) return;
      used.add(sel);
      if (idOf(sel)) usedIds.add(idOf(sel));
    };
    use(q('langSelect'));
    use(q('setupEntSelect'));
    const isUsed = (sel) => used.has(sel) || (!!idOf(sel) && usedIds.has(idOf(sel)));
    const set = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (s.left) return { set, left: steps.slice(i).map((x) => x.what) };
      const want = s.texts.filter(Boolean).map(norm);
      const find = () => {
        const sels = s.only?.() ? [s.only()] : [...document.querySelectorAll('select')].filter((sel) => !isUsed(sel));
        for (const sel of sels) {
          const o = [...sel.options].find((x) => s.values?.includes(x.value)) || [...sel.options].find((x) => want.includes(norm(x.text)));
          if (o) return { sel, o };
        }
        return null;
      };
      const hit = await waitFor(find, 8000).catch(() => null);
      if (!hit) return { set, left: steps.slice(i).map((x) => x.what) };
      use(hit.sel);
      if (hit.sel.value !== hit.o.value) {
        hit.sel.value = hit.o.value;
        await sendChange(hit.sel);
      }
      set.push(s.what);
    }
    return { set, left: [] };
  }

  /**
   * Record page: click its Translations tab. The tab's title shows in the language you view ("Traductions"),
   * so it is found by its App Builder identifier (data-tab-value; dev org, checked live): background.js reads
   * the page metadata for the tab titled Standard.Tab.translations.
   */
  async function fillDataTranslation(p) {
    const page = await waitFor(() => deepFind((e) => e.tagName.toLowerCase().startsWith('forcegenerated-flexipage_')), 15000).catch(() => null);
    if (!page) {
      toast('This record page did not finish loading, so its Translations tab was not found. Reload the page, then click its Translations tab.', true);
      return finish();
    }
    const found = await ask({ type: 'sftl:translationsTab', flexipage: page.tagName.toLowerCase(), object: p?.object || null }, 20000).catch((e) => ({ error: e.message }));
    if (found?.error) {
      toast(`Could not read the tabs of this record page: ${found.error}`, true);
      return finish();
    }
    const ids = found?.ids || [];
    const isTab = (e) => e.getAttribute('role') === 'tab' || e.getAttribute('data-tab-value') !== null;
    const tab = ids.length
      ? await waitFor(() => deepFind((e) => isTab(e) && ids.includes(e.getAttribute('data-tab-value'))), 15000).catch(() => null)
      : null;
    if (!tab) {
      toast('No "Translations" tab on this record page. An admin adds it in Lightning App Builder. Or use Workbench Export/Import (Data).', true);
      return finish();
    }
    tab.click();
    toast('Opened the Translations tab. Add or edit the row for your language, then Save.');
    finish();
  }

  /** querySelector that also looks inside shadow roots (Lightning components). */
  /** Every element matching `sel`, inside shadow roots too (the bot builder's lists and grid are in them, #140). */
  function deepAll(sel, root = document, out = []) {
    for (const e of root.querySelectorAll('*')) {
      if (e.matches(sel)) out.push(e);
      if (e.shadowRoot) deepAll(sel, e.shadowRoot, out);
    }
    return out;
  }

  function deepFind(pred, root = document) {
    for (const e of root.querySelectorAll('*')) {
      if (pred(e)) return e;
      if (e.shadowRoot) {
        const hit = deepFind(pred, e.shadowRoot);
        if (hit) return hit;
      }
    }
    return null;
  }

  /** Sets a <select> by option value, else by visible text. Waits for the page to update. */
  async function choose(q, suffix, values, labels = []) {
    const sel = q(suffix);
    if (!sel) return false;
    if (values.includes(sel.value)) return true;
    const opt = findOption(sel, values, labels);
    if (!opt) return false;
    // Already shown (picked by label: the Object list's values are key prefixes like "a00", not API names). A
    // change sent anyway reloaded the grid for nothing (issue #56).
    if (opt === sel.selectedOptions[0]) return true;
    sel.value = opt.value;
    await sendChange(sel);
    return true;
  }

  function findOption(sel, values, labels = []) {
    if (!sel) return null;
    const wantLabels = labels.filter(Boolean).map(norm);
    return [...sel.options].find((o) => values.includes(o.value)) || [...sel.options].find((o) => wantLabels.includes(norm(o.text))) || null;
  }

  function setSelect(sel, values, labels = []) {
    const opt = findOption(sel, values, labels);
    if (!opt) return false;
    sel.value = opt.value;
    return true;
  }

  /**
   * Tells the Translate page that a list changed, then waits until the page has applied its answer before the next
   * change (sftlWait.answered: each answer replaces the page's ViewState value). Two changes sent together were
   * handled out of order: the page stayed on Action under another Setup Component (dev org, French, issue #56).
   */
  async function sendChange(sel) {
    const read = () => document.getElementById('com.salesforce.visualforce.ViewState')?.value ?? null;
    // 8 s: answers came in 0.2 to 0.6 s for every list tried (dev org, Dec 2026); a list that gets none costs no more.
    const ok = await globalThis.sftlWait.answered(() => sel.dispatchEvent(new Event('change', { bubbles: true })), read, { timeout: 8000 });
    if (!ok) logEvent('warn', 'auto-fill', 'No page answer after a list change', { list: (sel.id || '').split(':').pop(), value: sel.value });
    await quiet();
  }

  /** Picklist Value tree: expand the field's node, then find the value under it. Verified live (Nov 2026). */
  async function findTreeRow(parents, candidates, log = true, onlyUnder = false) {
    const want = candidates.filter(Boolean).map(norm);
    const pw = parents.filter(Boolean).map(norm);
    const label = (li) => norm(li.querySelector(':scope > .x-tree-node-el .x-tree-node-anchor')?.innerText);
    const nodes = () => [...document.querySelectorAll('li.x-tree-node')];
    // Two fields can share a label (e.g. standard and custom "Account Type"): try each.
    const parentNodes = nodes().filter((li) => pw.includes(label(li)));
    for (const li of parentNodes) {
      const el = li.querySelector(':scope > .x-tree-node-el');
      if (el?.classList.contains('x-tree-node-collapsed')) {
        li.querySelector(':scope > .x-tree-node-el .x-tree-ec-icon')?.dispatchEvent(new MouseEvent('click', { bubbles: true, view: window }));
        await waitFor(() => li.querySelector('li.x-tree-node'), 5000).catch(() => null);
      }
      const hit = [...li.querySelectorAll('li.x-tree-node')].find((k) => want.includes(label(k)));
      if (hit) return hit.querySelector(':scope > .x-tree-node-el');
    }
    // No field given or not found under it: a value already visible anywhere. With a field given, only on
    // the last try: a tree about to be replaced can show another field's value with the same label.
    if (pw.length && (!log || onlyUnder)) {
      if (onlyUnder && log) logEvent('warn', 'auto-fill', 'Row not found under its parent', { parent: parents, looking_for: candidates, parentNodes: parentNodes.length });
      return null;
    }
    const any = nodes().find((li) => want.includes(label(li)) && !pw.includes(label(li)));
    if (!any && log) logEvent('warn', 'auto-fill', 'Picklist value not found in the tree', { field: parents, looking_for: candidates, fieldNodes: parentNodes.length });
    return any ? any.querySelector(':scope > .x-tree-node-el') : null;
  }

  /**
   * Layout Section tree (layout → sections), parent unknown: open each layout and collect every
   * match. A closed node's children are not on the page, so a search of what is visible stops at
   * whichever layout happens to be open (bug: a section under a closed layout missed).
   * Returns [{ row, place }], first match first.
   */
  async function findInEveryNode(candidates, log = true) {
    const want = candidates.filter(Boolean).map(norm);
    const anchor = (li) => (li.querySelector(':scope > .x-tree-node-el .x-tree-node-anchor')?.innerText || '').trim();
    const nodeEl = (li) => li.querySelector(':scope > .x-tree-node-el');
    const isClosed = (li) => nodeEl(li)?.classList.contains('x-tree-node-collapsed');
    const toggle = (li) => li.querySelector(':scope > .x-tree-node-el .x-tree-ec-icon')?.dispatchEvent(new MouseEvent('click', { bubbles: true, view: window }));
    const tops = [...document.querySelectorAll('li.x-tree-node')].filter((li) => !li.parentElement?.closest('li.x-tree-node'));
    const hits = [];
    const stopAt = Date.now() + 60000; // ponytail: 60 s budget; a layout list longer than that gets a partial search
    for (const li of tops) {
      if (Date.now() > stopAt) break;
      const opened = isClosed(li);
      if (opened) {
        toggle(li);
        // Done once it is no longer closed (an empty layout turns into a leaf, with no children).
        await waitFor(() => !isClosed(li) && !nodeEl(li).classList.contains('x-tree-node-loading'), 4000).catch(() => null);
      }
      const hit = [...li.querySelectorAll('li.x-tree-node')].find((k) => want.includes(norm(anchor(k))));
      if (hit) hits.push({ row: nodeEl(hit), place: anchor(li) });
      else if (opened) toggle(li); // close layouts opened for nothing, so the list stays short
    }
    if (!hits.length && log) logEvent('warn', 'auto-fill', 'Section not found in any layout', { looking_for: candidates, layouts: tops.length });
    else if (hits.length > 1) logEvent('info', 'auto-fill', `Section found in ${hits.length} layouts`, { looking_for: candidates, layouts: hits.map((h) => h.place) });
    return hits;
  }

  /**
   * Path Step Rich Text: the master cell shows the guidance as raw HTML (checked live: it equals Info exactly).
   * Fallback when the exact compare misses: compare the text without tags, entities and spaces, and
   * accept a prefix either way (a cut-off cell, or a shortened candidate). Returns a row scorer.
   */
  function richTextMatcher(candidates) {
    // Same entity rules as htmlLines() in locator.js (no innerHTML: Salesforce pages may enforce Trusted Types).
    const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    const decode = (s) =>
      s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
        e[0] === '#' ? cp(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)), m) : ENT[e.toLowerCase()] ?? m
      );
    const cp = (n, m) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m);
    const key = (s) =>
      decode(String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/<[^>]*$/, ' '))
        .replace(/(\.\.\.|…)\s*$/, '')
        .replace(/[\s\u200B-\u200D\uFEFF]+/g, '')
        .toLowerCase();
    const want = candidates.filter(Boolean).map(key).filter(Boolean);
    return (row) => {
      const c = key(row.querySelector('.x-grid3-col-masterLabel')?.innerText);
      if (!c) return 0;
      if (want.includes(c)) return 3;
      if (c.length >= 12 && want.some((w) => w.startsWith(c))) return 2;
      if (want.some((w) => w.length >= 12 && c.startsWith(w))) return 1;
      return 0;
    };
  }

  // Workbench components whose rows can share a text with no Id the panel knows (#138).
  const SAME_TEXT_COMPONENTS = new Set(['ReportBucketField', 'ReportAggregate', 'ReportCustomDetailField', 'ReportChart']);
  function sameTextRows(row) {
    const t = norm(row.querySelector('.x-grid3-col-masterLabel')?.innerText);
    return [...document.querySelectorAll('.x-grid3-row')].filter((r) => norm(r.querySelector('.x-grid3-col-masterLabel')?.innerText) === t).length;
  }

  // rowId: the item's Salesforce Id (a report, dashboard or dashboard component, #138). The row is found by it on each
  // grid page (background.js reads the grid's store); its text is used only when the store cannot be read.
  async function findGridRow(candidates, scorer = null, withCell = null, rowId = null) {
    const want = candidates.filter(Boolean).map(norm);
    await waitFor(() => document.querySelector('.x-grid3-row'), 10000).catch(() => null);
    let byId = !!rowId;
    const bestBy = (rows) => {
      let top = null;
      let topScore = 0;
      for (const r of rows) {
        const s = scorer(r);
        if (s > topScore) [top, topScore] = [r, s];
      }
      return top;
    };
    for (let page = 0; page < 40; page++) {
      const rows = [...document.querySelectorAll('.x-grid3-row')];
      // `withCell`: another cell of the row (a flow grid's Screen, Choice or element column), for rows of the same text.
      const other = withCell && norm(withCell);
      if (byId) {
        const res = await ask({ type: 'sftl:gridRowIndex', rowId }).catch(() => null);
        const index = res?.index;
        // The store and the page's rows must be the same grid: else the index could mark another row (#139).
        if (typeof index !== 'number' || res.count !== rows.length) byId = false;
        else if (index >= 0 && rows[index]) return rows[index];
      }
      // No Id search and no text to look for: nothing to page through.
      if (!byId && !want.length && !scorer) return null;
      // Found by Id: another row of the same text on this page is never the one (it is another report's).
      const hit = byId
        ? null
        : (other && rows.find((r) => want.includes(norm(r.querySelector('.x-grid3-col-masterLabel')?.innerText)) && [...r.querySelectorAll('.x-grid3-cell-inner')].some((c) => norm(c.innerText) === other))) ||
          rows.find((r) => want.includes(norm(r.querySelector('.x-grid3-col-masterLabel')?.innerText))) ||
          rows.find((r) => [...r.querySelectorAll('.x-grid3-cell-inner')].some((c) => want.includes(norm(c.innerText)))) ||
          (scorer && bestBy(rows));
      if (hit) return hit;
      // Workbench pager: <table id="nextBtn" class="x-btn ..."><button>. Verified in a grid of several pages (Nov 2026).
      const nextWrap = document.querySelector('#nextBtn') || document.querySelector('.x-tbar-page-next')?.closest('table');
      const next = nextWrap?.querySelector('button') || nextWrap;
      if (!next || next.disabled || nextWrap.classList.contains('x-item-disabled')) {
        logEvent('warn', 'auto-fill', `Row not found after ${page + 1} grid page(s)`, { looking_for: candidates, pager: !!nextWrap });
        return null;
      }
      const firstLabel = () => document.querySelector('.x-grid3-col-masterLabel')?.innerText;
      const before = firstLabel();
      next.click();
      await waitFor(() => firstLabel() !== before, 8000).catch(() => null);
      await quiet();
    }
    return null;
  }

  // Chrome slows timers in background tabs and Salesforce may not render there.
  // Time spent hidden does not count toward a timeout, so switching tabs never aborts a step.
  function waitFor(fn, timeout = 8000) {
    return new Promise((resolve, reject) => {
      let elapsed = 0;
      let last = Date.now();
      (function tick() {
        let v = null;
        try {
          v = fn();
        } catch {}
        if (v) return resolve(v);
        const now = Date.now();
        if (!document.hidden) elapsed += Math.min(now - last, 1000);
        last = now;
        if (elapsed > timeout) return reject(new Error('page did not finish loading'));
        setTimeout(tick, 200);
      })();
    });
  }

  function whenVisible() {
    if (!document.hidden) return Promise.resolve();
    return new Promise((resolve) => {
      const on = () => {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', on);
        resolve();
      };
      document.addEventListener('visibilitychange', on);
    });
  }

  /** Resolves once the page has had no DOM changes for `idle` ms (Visualforce AJAX finished). */
  function quiet(idle = 700, max = 10000) {
    return new Promise((resolve) => {
      let timer = setTimeout(done, idle);
      const stop = setTimeout(done, max);
      const obs = new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(done, idle);
      });
      obs.observe(document.body, { subtree: true, childList: true, attributes: true });
      function done() {
        obs.disconnect();
        clearTimeout(timer);
        clearTimeout(stop);
        resolve();
      }
    });
  }

  /**
   * Rename Tabs and Labels (issue #126) and custom label translations (issue #131): a thin border on the one
   * field to change, and an arrow with "Update this" right after it. In the page's flow, so it pushes "Example: …" aside and covers nothing. No innerHTML (Trusted Types).
   */
  function pointAt(input) {
    document.getElementById('sftl-pointer')?.remove(); // auto-fill can run a second time
    const svgEl = (tag, attrs) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };
    const arrow = svgEl('svg', { width: 34, height: 20, viewBox: '0 0 34 20' });
    arrow.append(svgEl('path', { d: 'M2 10 L13 2 V7 H32 V13 H13 V18 Z', fill: '#ff9a3c' }));
    const note = document.createElement('span');
    note.textContent = 'Update this';
    note.style.cssText = 'margin-left:4px;padding:3px 8px;border-radius:4px;background:#ff9a3c;color:#3a1d00;font:bold 12px/1.3 Arial,sans-serif';
    const pointer = document.createElement('span');
    pointer.id = 'sftl-pointer';
    pointer.setAttribute('aria-hidden', 'true'); // Check this page skips it; the toast says the same
    pointer.style.cssText = 'display:inline-flex;align-items:center;margin:0 8px;vertical-align:middle;white-space:nowrap';
    pointer.append(arrow, note);
    input.after(pointer);
    input.style.outline = '2px solid #ff9a3c';
    input.style.outlineOffset = '1px';
    if (input.tagName === 'TEXTAREA') input.style.verticalAlign = 'middle'; // else the arrow sits at its bottom edge
    input.scrollIntoView({ block: 'center' });
  }

  // inside: Workbench rows fill a table that hides its overflow, so a box drawn outside the row loses an edge.
  function mark(node, focus, inside = false) {
    node.style.outline = '3px solid #ff9a3c';
    node.style.outlineOffset = inside ? '-3px' : '1px';
    node.scrollIntoView({ block: 'center' });
    if (focus) node.focus?.();
  }

  // The message stays until it is closed or the next one replaces it (issue #135): it is often the only
  // instruction on the page. pageTexts.js skips it by its id.
  function toast(message, warn = false, logIt = true) {
    if (logIt) logEvent(warn ? 'warn' : 'info', 'auto-fill', message);
    loadFonts();
    let box = document.getElementById('sftl-toast');
    const fresh = !box;
    if (fresh) {
      box = document.createElement('div');
      box.id = 'sftl-toast';
      const status = document.createElement('span');
      status.setAttribute('role', 'status');
      status.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere';
      const close = document.createElement('button');
      close.type = 'button'; // some of these pages are one big form
      close.textContent = '×';
      close.setAttribute('aria-label', 'Close message');
      close.title = 'Close';
      // revert: the page's own button styles stay off it, and the browser's focus ring stays on.
      close.style.cssText = 'all:revert;flex:none;width:24px;height:24px;margin:-3px -6px 0 0;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;font:20px/1 Arial,sans-serif;cursor:pointer';
      close.addEventListener('click', () => box.remove());
      box.append(status, close);
      document.body.prepend(box); // first on the page: Tab reaches Close at once
    }
    box.style.cssText = `position:fixed;top:8px;left:0;right:0;margin:0 auto;z-index:2147483647;box-sizing:border-box;
      width:fit-content;max-width:min(560px,calc(100% - 16px));max-height:calc(100% - 16px);overflow:auto;display:flex;gap:8px;align-items:flex-start;
      padding:8px 12px;border-radius:6px;font:13px/1.4 "SFTL Plex Sans",system-ui,"Segoe UI",Arial,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.2);
      text-align:left;background:${warn ? '#fbece0' : '#e9efe1'};color:${warn ? '#a4461a' : '#3f6b3a'};border:1px solid ${warn ? '#a4461a' : '#3f6b3a'}`;
    const text = `SF Translation Locator: ${message}`;
    box.sftlText = text;
    // A screen reader reads a change in a status region that is already on the page, not one that arrives filled.
    if (fresh) setTimeout(() => (box.firstChild.textContent = box.sftlText), 100);
    else box.firstChild.textContent = text;
  }
})();
