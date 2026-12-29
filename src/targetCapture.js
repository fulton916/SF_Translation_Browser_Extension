// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Target capture: remembers what was right-clicked or pointed at with Alt+Shift+T, and describes it for the lookup (its
// text and the Lightning metadata around it). "Check this page" describes each text the same way. Content script, loaded
// before content.js, which starts it (a classic script there, no import/export).
globalThis.sftlTargetCapture = (() => {
  const { ON_SITE, logEvent, focusedDeep, deepFind } = globalThis.sftlPageTools; // src/pageTools.js
  const HINT_ATTRS = ['data-target-selection-name', 'field-name', 'data-field-api-name', 'data-api-name', 'object-api-name', 'data-id'];
  const PANEL = 'sftl-panel-host';
  let lastTarget = null;

  /**
   * Starts listening. Once per page: background.js can load these files again into a page that has them, and content.js
   * then stops before this. isOff(): the admin took the site permission away while the page was open.
   */
  function start(isOff) {
    document.addEventListener(
      'contextmenu',
      (e) => {
        const path = e.composedPath().filter((n) => n instanceof Element);
        lastTarget = { path, at: Date.now() };
      },
      true
    );

    // Keyboard shortcut Alt+Shift+T: same lookup as the right-click menu, for the highlighted text, the
    // element with the keyboard focus or the one under the mouse, whichever the user moved last (#207). A page listener, not chrome.commands, so automated key presses reach it too.
    // pointermove too: Chrome sends no mousemove over disabled buttons (C-02: calendar "Today").
    let pointerPath = null;
    let pointerXY = null;
    // The focused element when the pointer was last used: another one now means the focus moved later. Compared, not
    // heard: a focus move inside one shadow root sends the document no event.
    let focusAtPointer = null;
    let screenXY = null;
    let byFocus = false; // the last lookup was of the focused element
    let cameFrom = null; // the element the last lookup left the focus on
    let backFromPanel = false; // the pointer was used while the panel had the focus
    const startedAt = Date.now();
    const pointerUsed = () => {
      const now = focusedDeep();
      // The focus is in the panel: the element that gets it back when the panel closes is no new choice.
      backFromPanel = inPanel(now);
      focusAtPointer = window.top !== window && cameFrom && !document.hasFocus() ? cameFrom : now;
      byFocus = false;
    };
    const onPointer = (e) => {
      pointerPath = e.composedPath();
      pointerXY = [e.clientX, e.clientY];
      // Chrome also sends a move when the page loads or scrolls under a pointer at rest: a first one while the page
      // loads, and one at the same place on the screen, are not the user's.
      const moved = screenXY ? screenXY[0] !== e.screenX || screenXY[1] !== e.screenY : Date.now() - startedAt > 2000;
      screenXY = [e.screenX, e.screenY];
      if (moved) pointerUsed();
    };
    // A click moves the focus between its down and its up: the pointer is still what the user moved last.
    // Tab into a filled field highlights its value, and Chrome keeps that highlight when the focus moves on (seen live):
    // nobody chose this text, so the shortcut leaves it out. A click or a key that highlights makes it the user's own.
    let tabHighlight = '';
    const noteTab = (e) => {
      if (e.key !== 'Tab') return;
      const text = String(window.getSelection() || '').trim();
      if (text && text === globalThis.sftlPointer.fieldHighlight(focusedDeep())) tabHighlight = text;
    };
    document.addEventListener('pointerdown', () => (pointerUsed(), (tabHighlight = '')), true);
    document.addEventListener('pointerup', pointerUsed, true);
    window.addEventListener('keyup', noteTab, true);
    const inPanel = (el) => globalThis.sftlPointer.insideId(globalThis.sftlPointer.composedAncestors(el), PANEL);

    /** The element with the keyboard focus, when the focus moved after the pointer; else null. */
    function focusChosen() {
      const el = focusedDeep();
      if (!el || el === document.body || el === document.documentElement || el === focusAtPointer) return null;
      // The panel takes the focus when it opens: after a lookup by pointer, the pointer still decides.
      if (inPanel(el) && pointerPath && !byFocus) return null;
      return el;
    }
    document.addEventListener('mousemove', onPointer, { capture: true, passive: true });
    document.addEventListener('pointermove', onPointer, { capture: true, passive: true });
    // A frame forgets its focused element when the focus moves to the panel in the top page (seen live: a Setup
    // page's frame). Focusing the frame again, as closing the panel does, puts it back (issue #136). A click forgets it.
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
        // The keyboard moved the focus away: coming back to the same element is a new choice.
        const now = focusedDeep();
        if (!inPanel(now)) {
          if (backFromPanel) focusAtPointer = now;
          else if (now !== focusAtPointer) focusAtPointer = null;
          backFromPanel = false;
          noteTab(e);
          // In another element these keys leave the field's highlight as it is.
          const inField = tabHighlight && globalThis.sftlPointer.fieldHighlight(now) === tabHighlight;
          if ((inField && /^(Arrow|Home$|End$|Page)/.test(e.key)) || ((e.ctrlKey || e.metaKey) && e.code === 'KeyA')) tabHighlight = '';
        }
        if (!(e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyT') || !window.__sftlAlive()) return;
        if (isOff() || (ON_SITE && !e.isTrusted)) return;
        e.preventDefault();
        e.stopPropagation();
        // Highlighted text: its own element; else the focused element or the one under the pointer (src/pointerTarget.js).
        let path = (pointerPath || []).filter((n) => n instanceof Element);
        let name = '';
        let selection = window.getSelection();
        if (tabHighlight && String(selection || '').trim() === tabHighlight) selection = null;
        const focused = focusChosen();
        try {
          if (focused) {
            const target = globalThis.sftlPointer.focusTarget(focused);
            // A bot message's box: its text is the message, not its label (describeTarget reads it from the box).
            const own = globalThis.sftlPointer.composedAncestors(focused);
            const message = focused.tagName === 'TEXTAREA' && chatHints(own).chat === 'bot' && chatHints(own).chatPart === 'message';
            // Highlighted text is looked up as itself, not as the field's label.
            const plain = message || Boolean(String(selection || '').trim());
            path = globalThis.sftlPointer.shortcutPath({ doc: document, selection, pointerPath: plain ? own : target.path });
            if (!plain) name = target.name;
          } else path = globalThis.sftlPointer.shortcutPath({ doc: document, selection, pointerPath, pointerXY });
        } catch (err) {
          logEvent('warn', 'shortcut', 'Could not read the element under the pointer', { error: String(err) });
        }
        // Pointing at this extension's own panel: nothing to look up.
        if (globalThis.sftlPointer?.insideId(path, PANEL)) return;
        lastTarget = { path, name, at: Date.now() };
        byFocus = Boolean(focused);
        cameFrom = focusedDeep();
        const selectionText = String(selection || '').trim();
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
  }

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
    // The focused element's own name (focusTarget in src/pointerTarget.js): a field's label, not its value.
    if (path === lastTarget?.path && lastTarget.name) {
      text = lastTarget.name;
      if (hints.fieldPart === 'value') hints.fieldPart = 'label';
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
    // A classic page's buttons are input elements: their text is their value.
    const top = path[0];
    if (top?.tagName === 'INPUT' && /^(button|submit|reset)$/.test(top.type) && top.value.trim()) return top.value.trim();
    for (const el of path.slice(0, 6)) {
      if (isAssistive(el)) continue;
      const t = visibleText(el);
      if (t && t.length <= 300) return t.split('\n')[0].trim();
      const label = el.getAttribute('title') || el.getAttribute('aria-label');
      if (label) return label.trim();
    }
    return '';
  }

  return { start, describeTarget };
})();
