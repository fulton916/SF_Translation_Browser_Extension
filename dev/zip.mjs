// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Release zip: `npm run zip` writes SF-Translation-Locator-<manifest version>.zip next to manifest.json.
// It holds one folder, SF-Translation-Locator/, with what Chrome loads (manifest.json and src/) plus
// LICENSE and README.md. Not test/, dev/, dev.json, media/ (no page loads it; README.md links to it on GitHub),
// .claude/ or .github/.
// No dependencies: Node's zlib deflates each file and this file writes the zip records.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

export const FOLDER = 'SF-Translation-Locator';
const TOP_FILES = ['manifest.json', 'LICENSE', 'README.md'];
const TOP_DIRS = ['src'];

/**
 * Repo-relative paths (forward slashes, sorted) of every file that goes in the zip: only files git tracks,
 * so a stray log export, CSV or Thumbs.db under src/ never ships. Without git (a "Download ZIP" copy) it
 * walks the folders and skips dotfiles.
 */
export function releaseFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--', ...TOP_FILES, ...TOP_DIRS], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const files = out.split('\0').filter(Boolean);
    if (files.length) return files.sort();
  } catch { /* no git: walk the folders below */ }
  const files = [...TOP_FILES];
  const walk = (dir) => {
    for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.isFile()) files.push(rel);
    }
  };
  TOP_DIRS.forEach(walk);
  return files.sort();
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Zip bytes for [{ name, data }] (names use forward slashes; UTF-8 flag set). */
export function zipEntries(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data, mtime = new Date() } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    const stored = packed.length >= data.length;
    const body = stored ? data : packed;
    const crc = crc32(data);
    const { time, date } = dosTime(mtime);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += 30 + nameBuf.length + body.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** { name, buffer } of the release zip for the repo at root. */
export function buildReleaseZip(root) {
  const { version } = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const entries = releaseFiles(root).map((rel) => {
    const abs = path.join(root, rel);
    return { name: `${FOLDER}/${rel}`, data: readFileSync(abs), mtime: statSync(abs).mtime };
  });
  return { name: `${FOLDER}-${version}.zip`, buffer: zipEntries(entries), count: entries.length };
}

// Run as a command (not imported by the test). realpath on both sides: a cwd typed in other letter case or
// reached through a junction must still count as this file.
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && isMain()) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { name, buffer, count } = buildReleaseZip(root);
  writeFileSync(path.join(root, name), buffer);
  console.log(`${name}: ${count} files, ${Math.round(buffer.length / 1024)} KB`);
}
