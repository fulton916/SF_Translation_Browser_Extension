// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Import this in a test file whose fake orgs have no namespace: the query for the org's own namespace (issue #194,
// sfApi.js knownNamespace) is answered "none" here, and every other request goes to the fetch the test sets.
const first = globalThis.fetch;
let fake = first;
const answer = async (url, init) => (/NamespacePrefix( |%20|\+)FROM( |%20|\+)Organization$/.test(String(url)) ? { ok: true, json: async () => ({ done: true, records: [{ NamespacePrefix: null }] }) } : fake(url, init));
Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => answer, set: (f) => (fake = f === answer ? first : f) });
