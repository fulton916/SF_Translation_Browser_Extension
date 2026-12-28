// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The release zip (`npm run zip`, dev/zip.mjs): one SF-Translation-Locator/ folder that Chrome can load
// with Load unpacked, holding every file the manifest and pages name and no test or dev file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { buildReleaseZip, FOLDER } from '../dev/zip.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const zip = buildReleaseZip(root);

/** Map of entry name → uncompressed bytes, read from the zip's central directory. */
function readZip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'end of central directory record');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, 'central directory entry');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    assert.equal(buf.readUInt32LE(local), 0x04034b50, `local header of ${name}`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + csize);
    out.set(name, method === 8 ? inflateRawSync(body) : Buffer.from(body));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const entries = readZip(zip.buffer);
const names = [...entries.keys()];

test('zip is named after the manifest version', () => {
  assert.equal(zip.name, `SF-Translation-Locator-${manifest.version}.zip`);
});

test('manifest.json sits at SF-Translation-Locator/manifest.json', () => {
  assert.ok(entries.has(`${FOLDER}/manifest.json`));
  assert.ok(names.every((n) => n.startsWith(`${FOLDER}/`)), 'every entry is inside the one folder');
});

test('every file the manifest names is in the zip', () => {
  const named = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...manifest.content_scripts.flatMap((c) => [...(c.js || []), ...(c.css || [])]),
  ];
  for (const f of named) assert.ok(entries.has(`${FOLDER}/${f}`), f);
});

test('every script, stylesheet and font the pages load is in the zip', () => {
  const pages = names.filter((n) => /\.(html|css)$/.test(n));
  assert.ok(pages.length > 0);
  for (const page of pages) {
    const text = entries.get(page).toString('utf8');
    const refs = [...text.matchAll(/(?:src|href)="([^"]+)"|url\("?([^")]+)"?\)/g)]
      .map((m) => m[1] || m[2])
      .filter((r) => !/^(https?:|data:|#|chrome)/.test(r));
    for (const ref of refs) {
      const target = path.posix.join(path.posix.dirname(page), ref);
      assert.ok(entries.has(target), `${page} loads ${ref}`);
    }
  }
});

test('LICENSE and README.md are in the zip', () => {
  assert.ok(entries.has(`${FOLDER}/LICENSE`));
  assert.ok(entries.has(`${FOLDER}/README.md`));
});

test('every file README.md links to by a relative path is in the zip', () => {
  const text = entries.get(`${FOLDER}/README.md`).toString('utf8');
  const refs = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1].split('#')[0]).filter((r) => r && !/^(https?|chrome|mailto):/.test(r));
  assert.ok(refs.includes('LICENSE'));
  for (const ref of refs) assert.ok(entries.has(`${FOLDER}/${ref}`), ref);
});

test('no test, dev or repository-only file is in the zip', () => {
  const banned = /^SF-Translation-Locator\/(test|dev|media|\.claude|\.github|node_modules)\/|\/dev\.json$|\.zip$|\/package\.json$|\/CLAUDE\.md$/;
  assert.deepEqual(names.filter((n) => banned.test(n)), []);
});

test('each file in the zip matches the source byte for byte', () => {
  for (const [name, data] of entries) {
    const rel = name.slice(FOLDER.length + 1);
    assert.ok(readFileSync(path.join(root, rel)).equals(data), rel);
  }
});
