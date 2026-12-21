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

// Experience Cloud site pages (issue #84), in every form: x.my.site.com, x--uat.sandbox.my.site.com, x-dev-ed.develop.my.site.com.
// Optional: a new required host would turn the extension off for current users until they accept it. So the pattern is
// in manifest.json optional_host_permissions only, the toolbar popup asks for it, and background.js then registers
// the content scripts. A site on the company's own domain (help.company.com) is not covered.
const SITE_SUFFIX = '.my.site.com';
export const SITE_PAGES = [`https://*${SITE_SUFFIX}/*`];

/**
 * The My Domain host of the org a site host belongs to, or null for a host that is no site. Both have the same
 * My Domain name and partition (read in six orgs' Domain records, Dec 2026: production, Developer Edition, sandbox, scratch).
 */
export const siteOrgHost = (host) => (host.endsWith(SITE_SUFFIX) ? host.slice(0, -SITE_SUFFIX.length) + '.my.salesforce.com' : null);

/** The https origin of the org `url` belongs to (a site page: its org's My Domain), or null when it is no org or site page. */
export function orgOrigin(url) {
  let u;
  try {
    u = new URL(url || '');
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const siteOrg = siteOrgHost(u.hostname);
  if (siteOrg) return `https://${siteOrg}`;
  return ORG_HOST_SUFFIXES.some((suffix) => u.hostname.endsWith(suffix)) ? u.origin : null;
}
