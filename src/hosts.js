// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Salesforce org page hosts, in one place (issue #77). The toolbar report button (popup.js via reportPath),
// the report page (reportPage.js) and the right-click menu (background.js) all use this list, and
// manifest.json content_scripts.matches holds the same patterns (test/hosts.test.js checks they agree).
// New org domains (Gov Cloud, China: issue #26) go here and in manifest.json. getSession in sfApi.js also maps
// a page host to its API host and sid cookie by these suffixes, and locator.js tells Setup pages by them.
//
// Each suffix covers the org's sandbox, scratch and Developer Edition forms too, for example
// x--uat.sandbox.my.salesforce.com, x.scratch.lightning.force.com, x-dev-ed.develop.my.salesforce.com,
// and Visualforce pages (x--c.vf.force.com). Salesforce sites that are not orgs (help, Trailhead,
// developer docs: <name>.salesforce.com) do not match.
export const ORG_HOST_SUFFIXES = ['.force.com', '.my.salesforce.com', '.my.salesforce-setup.com'];

/** The same hosts as Chrome match patterns (chrome.tabs.query, contextMenus documentUrlPatterns, manifest). */
export const ORG_PAGES = ORG_HOST_SUFFIXES.map((suffix) => `https://*${suffix}/*`);

/** The https origin of `url` when it is a Salesforce org page, else null. */
export function orgOrigin(url) {
  let u;
  try {
    u = new URL(url || '');
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  return ORG_HOST_SUFFIXES.some((suffix) => u.hostname.endsWith(suffix)) ? u.origin : null;
}
