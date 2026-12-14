// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Toolbar popup: "Check this page" for this tab, the missing-translations report for its org, and the test log.

import { reportPath } from './report.js';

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
}
$('log').addEventListener('click', () => openNext('src/log.html', tab).then(() => window.close()));
