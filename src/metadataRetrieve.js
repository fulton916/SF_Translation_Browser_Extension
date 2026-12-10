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
    if (Date.now() - started > maxWaitMs) throw new SfError(408, `The retrieve did not finish in ${Math.round(maxWaitMs / 60000)} minutes.`);
  }
}
