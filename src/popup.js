// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Toolbar popup: "Check this page" for this tab, the missing-translations report for its org, and the test log.

import { reportPath } from './report.js';
import { SITE_PAGES } from './hosts.js';

const $ = (id) => document.getElementById(id);

/** Opens an extension page next to `tab`, in its window. */
const openNext = (path, tab) =>
  chrome.tabs.create({
    url: chrome.runtime.getURL(path),
    ...(tab?.windowId != null ? { windowId: tab.windowId } : {}),
    ...(tab?.index != null ? { index: tab.index + 1 } : {}),
  });

let tab;
let path; // the report page of the tab's org; null: the tab is no org or site page
const notes = Object.fromEntries(['check', 'report'].map((id) => [id, $(`${id}-note`).textContent]));

/** Reads the open tab, and offers what needs an org page only on one. */
async function readTab() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  path = reportPath(tab?.url);
  for (const id of ['check', 'report']) {
    $(id).disabled = !path;
    $(`${id}-note`).textContent = path ? notes[id] : 'Open a Salesforce tab of the org first.';
  }
}
await readTab();

// background.js runs the check and shows it in the page's panel, as the panel's own button does.
$('check').addEventListener('click', async () => {
  $('check').disabled = true;
  try {
    await chrome.runtime.sendMessage({ type: 'sftl:checkPage', tab: { id: tab.id, url: tab.url } });
    window.close();
  } catch (e) {
    $('check').disabled = false;
    $('check-note').textContent = e.message;
  }
});
$('report').addEventListener('click', () => openNext(path, tab).then(() => window.close()));

// Experience Cloud site pages are an optional host (issue #84): offered on every page until Chrome grants it.
// background.js turns the pages on when it does.
if (!(await chrome.permissions.contains({ origins: SITE_PAGES }))) {
  $('sites').hidden = false;
  $('sites').addEventListener('click', async () => {
    try {
      // Chrome asks only from a click: request() is the first call here.
      const granted = await chrome.permissions.request({ origins: SITE_PAGES });
      $('sites').disabled = granted;
      $('sites-note').textContent = granted ? 'Turned on. Right-click text on a site page.' : 'Not turned on. Click again to allow it.';
      if (granted) await readTab(); // a site tab's address can be read only now
    } catch (e) {
      $('sites-note').textContent = e.message;
    }
  });
}
$('log').addEventListener('click', () => openNext('src/log.html', tab).then(() => window.close()));
