// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The separator of the exported CSV files (issue #143). Excel splits a double-clicked CSV at the Windows list
// separator: ; where the decimal sign is a comma (French, German, Polish…), so a comma file opens in one column there.
// Excel's "sep=;" first line would say it in the file, but Excel then reads the file as ANSI and garbles accents.
// An extension cannot read the Windows setting: the browser's language gives the start value, and the pick is kept.

const KEY = 'csvSeparator';
export const SEPARATORS = [',', ';'];

/** The separator Excel most likely expects for the language `locale` ("fr", "de-CH"…). Swiss Windows uses ; too. */
export function defaultSeparator(locale) {
  try {
    if (new Intl.Locale(locale).region === 'CH') return ';';
    return new Intl.NumberFormat(locale).format(1.5).includes(',') ? ';' : ',';
  } catch {
    return ',';
  }
}

/** Sets `select` to the kept separator, else the language's, and keeps what the user picks (chrome.storage.local). */
export async function bindSeparator(select, storage = chrome.storage.local, locale = navigator.language) {
  select.value = defaultSeparator(locale);
  let picked = false;
  select.addEventListener('change', () => {
    picked = true;
    storage.set({ [KEY]: select.value }).catch(() => {});
  });
  const kept = (await storage.get(KEY).catch(() => ({})))[KEY];
  if (!picked && SEPARATORS.includes(kept)) select.value = kept;
}
