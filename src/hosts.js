// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Salesforce org page hosts, in one place (issue #77). The toolbar report button (popup.js via reportPath),
// the report page (reportPage.js) and the right-click menu (background.js) all use this list, and
// manifest.json content_scripts.matches holds the commercial patterns (test/hosts.test.js checks they agree).
// getSession in sfApi.js maps a page host to its API host and sid cookie with CLOUDS, and locator.js tells
// Setup and My Domain pages with isSetupHost and isMyDomainHost.
//
// Each suffix covers the org's sandbox, scratch and Developer Edition forms too, for example
// x--uat.sandbox.my.salesforce.com, x.scratch.lightning.force.com, x-dev-ed.develop.my.salesforce.com,
// and Visualforce pages (x--c.vf.force.com). Salesforce sites that are not orgs (help, Trailhead,
// developer docs: <name>.salesforce.com) do not match.

/**
 * The Salesforce clouds (issue #1). For each: the suffixes of its org pages, the My Domain (API) suffix, the
 * domain its sid cookies are set on, the Lightning and Setup suffixes that map to the My Domain host, and the
 * Setup suffixes.
 *  - commercial: Salesforce Help, "My Domain Login and Application URL Formats".
 *  - gov: Government Cloud Plus - Defense. Salesforce: "all orgs ... use salesforce.mil" host names; the
 *    .com host names map to .mil ones (lightning.force.mil, lightning.crmforce.mil, my.salesforce.mil).
 *    Government Cloud and Government Cloud Plus orgs use the commercial host names.
 *  - china: Salesforce on Alibaba Cloud. Its help maps *.force.com to *.sfcrmapps.cn, *.salesforce.com to
 *    sfcrmproducts.cn and *.salesforce-setup.com to *.setup.sfcrmproducts.cn.
 */
export const CLOUDS = [
  {
    id: 'commercial',
    pages: ['.force.com', '.my.salesforce.com', '.my.salesforce-setup.com'],
    myDomain: '.my.salesforce.com',
    cookieDomain: 'salesforce.com',
    toMyDomain: ['.lightning.force.com', '.my.salesforce-setup.com'],
    setup: ['.salesforce-setup.com'],
  },
  {
    id: 'gov',
    pages: ['.force.mil', '.crmforce.mil', '.my.salesforce.mil', '.my.salesforce-setup.mil'],
    myDomain: '.my.salesforce.mil',
    cookieDomain: 'salesforce.mil',
    toMyDomain: ['.lightning.force.mil', '.lightning.crmforce.mil', '.my.salesforce-setup.mil'],
    setup: ['.salesforce-setup.mil'],
  },
  {
    id: 'china',
    pages: ['.sfcrmapps.cn', '.my.sfcrmproducts.cn', '.setup.sfcrmproducts.cn'],
    myDomain: '.my.sfcrmproducts.cn',
    cookieDomain: 'sfcrmproducts.cn',
    // Alibaba Cloud names the Setup host my-domain.setup.sfcrmproducts.cn; the .my. form is mapped too.
    toMyDomain: ['.lightning.sfcrmapps.cn', '.my.setup.sfcrmproducts.cn', '.setup.sfcrmproducts.cn'],
    setup: ['.setup.sfcrmproducts.cn'],
  },
];

const COMMERCIAL = CLOUDS[0];
const OTHER_CLOUDS = CLOUDS.slice(1);
const pattern = (suffix) => `https://*${suffix}/*`;

export const ORG_HOST_SUFFIXES = CLOUDS.flatMap((c) => c.pages);

/** Commercial org pages as Chrome match patterns: manifest content_scripts and host_permissions. */
export const ORG_PAGES = COMMERCIAL.pages.map(pattern);

/**
 * Gov Cloud and China org pages. They are in manifest optional_host_permissions, not host_permissions: a new
 * required host would turn the extension off for current users until they accept it. The toolbar popup asks
 * for them (OPTIONAL_ORIGINS) and background.js then registers the content scripts on these pages.
 */
export const OPTIONAL_ORG_PAGES = OTHER_CLOUDS.flatMap((c) => c.pages).map(pattern);

/** What the popup asks Chrome for: the pages plus each cloud's cookie domain (getSession reads its sid cookies). */
export const OPTIONAL_ORIGINS = (() => {
  const all = [...new Set([...OTHER_CLOUDS.map((c) => `.${c.cookieDomain}`), ...OTHER_CLOUDS.flatMap((c) => c.pages)])];
  // https://*.salesforce.mil/* already covers https://*.my.salesforce.mil/*: keep only the widest.
  return all.filter((s) => !all.some((t) => t !== s && s.endsWith(t))).map(pattern);
})();

/** Every org page of every cloud: the right-click menu and the open-tab search. */
export const ALL_ORG_PAGES = [...ORG_PAGES, ...OPTIONAL_ORG_PAGES];

/** The cloud whose org pages include `host`, else null. */
export function cloudOf(host) {
  const h = String(host || '').toLowerCase();
  return CLOUDS.find((c) => c.pages.some((suffix) => h.endsWith(suffix))) || null;
}

/** True for a My Domain host (x.my.salesforce.com and its Gov Cloud and China forms): the API host. */
export const isMyDomainHost = (host) => CLOUDS.some((c) => String(host || '').toLowerCase().endsWith(c.myDomain));

/** True for a Setup host (x.my.salesforce-setup.com and its Gov Cloud and China forms). */
export const isSetupHost = (host) => CLOUDS.some((c) => c.setup.some((suffix) => String(host || '').toLowerCase().endsWith(suffix)));

/** The My Domain host a Lightning or Setup host maps to (demo.lightning.force.com → demo.my.salesforce.com), else the host itself. */
export function myDomainGuess(host) {
  const cloud = cloudOf(host);
  const suffix = cloud?.toMyDomain.find((s) => host.endsWith(s));
  return suffix ? host.slice(0, -suffix.length) + cloud.myDomain : host;
}

/** The https origin of `url` when it is a Salesforce org page, else null. */
export function orgOrigin(url) {
  let u;
  try {
    u = new URL(url || '');
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  return cloudOf(u.hostname) ? u.origin : null;
}
