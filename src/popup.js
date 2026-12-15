// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Toolbar popup: "Check this page" for this tab, the missing-translations report for its org, and the test log.

import { reportPath } from './report.js';
import { OPTIONAL_ORIGINS } from './hosts.js';

const $ = (id) => document.getElementById(id);

/** Opens an extension page next to `tab`, in its window. */
const openNext = (path, tab) =>
  chrome.tabs.create({
    url: chrome.runtime.getURL(path),
    ...(tab?.windowId != null ? { windowId: tab.windowId } : {}),
    ...(tab?.index != null ? { index: tab.index + 1 } : {}),
  });

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const path = reportPath(tab?.url);
if (path) {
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
} else {
  for (const id of ['check', 'report']) {
    $(id).disabled = true;
    $(`${id}-note`).textContent = 'Open a Salesforce tab of the org first.';
  }
  // Gov Cloud (.mil) and China (.cn) hosts are optional (issue #1). Until Chrome grants them, this popup cannot
  // read the address of such a tab, so it offers them here, where the other buttons need an org tab.
  if (!(await chrome.permissions.contains({ origins: OPTIONAL_ORIGINS }))) {
    $('clouds').hidden = false;
    $('clouds').addEventListener('click', async () => {
      // Chrome shows its prompt only from a click: request() is the first await in the handler.
      let granted;
      try {
        granted = await chrome.permissions.request({ origins: OPTIONAL_ORIGINS });
      } catch (e) {
        $('clouds-note').textContent = e.message;
        return;
      }
      if (!granted) {
        $('clouds-note').textContent = 'Not turned on. Click again to allow it.';
        return;
      }
      $('clouds').disabled = true;
      $('clouds-note').textContent = 'Turned on. Right-click text on a Gov Cloud or China Salesforce page.';
    });
  }
}
$('log').addEventListener('click', () => openNext('src/log.html', tab).then(() => window.close()));
