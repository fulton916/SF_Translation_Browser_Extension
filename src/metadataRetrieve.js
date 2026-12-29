// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Metadata API retrieve for the missing-translations report (issue #120). Read-only: a retrieve makes a zip file of
// the org's metadata and changes nothing. A Translations file holds only the parts of the package that was asked
// for, so one retrieve of some flows and tabs gives their translations in every language at once. readMetadata
// builds the whole file of a language each time (custom labels, report types…): about 45 s each in a large test sandbox.

import { API_VERSION, SfError, decodeXml, soapCall, xmlBlocks, xmlValue } from './sfApi.js';

const POLL_MS = 2000;
const MAX_WAIT_MS = 10 * 60 * 1000;
const FAILED_CHECKS = 3; // in a row: a short network failure does not end a retrieve that Salesforce is still making

/** The files of a zip: Map path → text. Stored and deflated entries, no zip64: what Salesforce sends. */
export async function unzipText(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is the last thing in the file, before a comment of at most 65,535 bytes.
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('The retrieved file is not a zip file.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const utf8 = new TextDecoder();
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('The retrieved zip file is damaged.');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith('/')) continue;
    // The local header has its own name and extra lengths.
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) out.set(name, utf8.decode(data));
    else if (method === 8) out.set(name, await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
    else throw new Error(`The retrieved zip file uses compression method ${method}.`);
  }
  return out;
}

/** The XML inside the root element of a file; '' for an empty one (<Translations/>). Throws when there is none. */
function insideRoot(xml, path) {
  if (/<[A-Za-z]\w*(?:\s[^>]*)?\/>\s*$/.test(xml) && !/<\/\w+>\s*$/.test(xml)) return '';
  const m = /<([A-Za-z]\w*)(?:\s[^>]*)?>([\s\S]*)<\/\1>\s*$/.exec(xml);
  if (!m) throw new Error(`The retrieved file ${path} could not be read.`);
  return m[2];
}

/** Waits `ms`, or rejects as soon as `signal` is aborted. */
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const stop = () => (clearTimeout(timer), reject(signal.reason));
    const timer = setTimeout(() => (signal?.removeEventListener('abort', stop), resolve()), ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/**
 * Retrieves `types` ({ metadata type → [full name] }, types without names left out) and returns their files:
 * Map path ("translations/fr.translation") → the XML inside the file's root element, as a readMetadata record has it.
 * Names the org cannot give are missing from the map.
 * Throws an SfError when the retrieve fails.
 */
export async function retrieveFiles(session, types, { pollMs = POLL_MS, maxWaitMs = MAX_WAIT_MS } = {}) {
  const version = API_VERSION.slice(1);
  const members = Object.entries(types)
    .filter(([, names]) => names.length)
    .map(([type, names]) => `<s:types>${names.map((n) => `<s:members>${n}</s:members>`).join('')}<s:name>${type}</s:name></s:types>`)
    .join('');
  const started = Date.now();
  const id = xmlValue(
    await soapCall(session, 'metadata', '', `<s:retrieve><s:retrieveRequest><s:apiVersion>${version}</s:apiVersion><s:singlePackage>true</s:singlePackage><s:unpackaged>${members}<s:version>${version}</s:version></s:unpackaged></s:retrieveRequest></s:retrieve>`),
    'id'
  );
  if (!/^[A-Za-z0-9]{15,18}$/.test(id || '')) throw new SfError(500, 'Salesforce did not start the retrieve.');
  let failed = 0;
  for (;;) {
    await wait(pollMs, session.signal);
    const xml = await soapCall(session, 'metadata', '', `<s:checkRetrieveStatus><s:asyncProcessId>${id}</s:asyncProcessId><s:includeZip>true</s:includeZip></s:checkRetrieveStatus>`).catch((e) => {
      if (e?.status === 401 || session.signal?.aborted || ++failed >= FAILED_CHECKS) throw e;
      return null;
    });
    if (xml == null) continue;
    failed = 0;
    // The zip is by far the largest part: cut it out before looking for the other tags.
    const zip = /<(?:[\w-]+:)?zipFile>([^<]*)</.exec(xml)?.[1] || '';
    const rest = zip ? xml.replace(zip, () => '') : xml;
    if (xmlValue(rest, 'done') === 'true') {
      const status = xmlBlocks(rest, 'status')[0];
      if (status !== 'Succeeded') throw new SfError(500, `Retrieve ${status || 'failed'}: ${xmlValue(rest, 'errorMessage') || decodeXml(xmlBlocks(rest, 'problem')[0] || 'no reason given')}`);
      const files = await unzipText(Uint8Array.from(atob(zip.replace(/\s+/g, '')), (c) => c.charCodeAt(0)));
      return new Map([...files].map(([path, text]) => [path, insideRoot(text, path)]));
    }
    if (Date.now() - started > maxWaitMs) throw new SfError(408, `The retrieve did not finish in ${maxWaitMs >= 120_000 ? `${Math.round(maxWaitMs / 60_000)} minutes` : `${Math.round(maxWaitMs / 1000)} seconds`}.`);
  }
}

const FLOWS_PER_PART = 10; // fewer flows are quick enough in one retrieve
const MAX_FLOW_PARTS = 5;

/**
 * `types` (as retrieveFiles takes them) as the packages to retrieve at the same time (issue #201): the flows shared out
 * over at most MAX_FLOW_PARTS, each with the Translations files of `flowLanguages`, and the rest with every Translations
 * file. The flow files take most of a retrieve's time, and a Translations file holds only the flows its package names.
 * Fewer than 2 parts of flows: `types` alone. Pure.
 */
export function retrieveParts(types, flowLanguages) {
  const { Flow: flows = [], ...rest } = types;
  const n = Math.min(MAX_FLOW_PARTS, Math.ceil(flows.length / FLOWS_PER_PART));
  if (n < 2) return [types];
  const flowParts = Array.from({ length: n }, (_, k) => ({ Flow: flows.filter((_f, i) => i % n === k), Translations: flowLanguages }));
  const more = Object.entries(rest).some(([type, names]) => (type === 'Translations' ? names.some((l) => !flowLanguages.includes(l)) : names.length));
  return [...(more ? [rest] : []), ...flowParts];
}

/**
 * retrieveFiles of several packages at the same time, their files as one Map. A Translations file is in more than one
 * of them, each time with its own package's items: their XML is joined, and one that a package asked for and did not
 * get is left out, as the other packages' items alone would look complete. A package that fails is asked for once
 * more, unless it ran out of time. One that fails again is told to `onFailed(error, types)` and the other packages' files
 * are kept (`keepLanguages`: also what they have of the Translations files the failed one asked for); throws when every
 * one failed, the session ended or the read was cancelled. `onProgress(done, total)`.
 */
export async function retrievePartFiles(session, parts, { onProgress, onFailed, keepLanguages = false, ...options } = {}) {
  const ended = (e) => e?.status === 401 || session.signal?.aborted;
  const failed = [];
  let done = 0;
  const sent = await Promise.all(
    parts.map(async (types) => {
      const files = await retrieveFiles(session, types, options)
        .catch((e) => {
          if (parts.length < 2 || ended(e) || e?.status === 408) throw e;
          return retrieveFiles(session, types, options);
        })
        .catch((e) => {
          if (ended(e)) throw e;
          failed.push([e, types]);
          return null;
        });
      onProgress?.(++done, parts.length);
      return files;
    })
  );
  if (failed.length === parts.length) throw failed[0][0];
  for (const f of failed) onFailed?.(...f);
  const out = new Map();
  for (const files of sent) for (const [path, xml] of files || []) out.set(path, path.startsWith('translations/') && out.has(path) ? out.get(path) + xml : xml);
  parts.forEach(({ Translations = [] }, i) => Translations.map((l) => `translations/${l}.translation`).forEach((path) => (sent[i] ? sent[i].has(path) : keepLanguages) || out.delete(path)));
  return out;
}
