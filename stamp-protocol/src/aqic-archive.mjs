import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

const curl = promisify(execFile);
const sha = /^[0-9a-f]{40}$/;
const blockSize = 512;
const maxArchive = 24 * 1024 * 1024;

export class ArchiveUnavailable extends Error {}

function field(bytes) {
  const end = bytes.indexOf(0);
  return bytes.subarray(0, end < 0 ? bytes.length : end).toString('ascii');
}

function octal(bytes) {
  const value = field(bytes).trim();
  if (!/^[0-7]+$/.test(value)) throw Error('Invalid TAR number');
  return Number.parseInt(value, 8);
}

function gitHash(type, content) {
  return createHash('sha1').update(`${type} ${content.length}\0`).update(content).digest();
}

function hashTree(entries) {
  const tree = new Map();
  for (const { path, blob, executable } of entries) {
    const parts = path.split('/');
    const leaf = parts.pop();
    let directory = tree;
    for (const name of parts) {
      if (!directory.has(name)) directory.set(name, new Map());
      directory = directory.get(name);
      if (!(directory instanceof Map)) throw Error('Archive path collision');
    }
    if (directory.has(leaf)) throw Error('Duplicate archive path');
    directory.set(leaf, { blob, executable });
  }

  function hash(directory) {
    const ordered = [...directory].map(([name, item]) => ({ name, item,
      sortKey: Buffer.from(name + (item instanceof Map ? '/' : '')) }));
    ordered.sort((a, b) => Buffer.compare(a.sortKey, b.sortKey));
    return gitHash('tree', Buffer.concat(ordered.flatMap(({ name, item }) =>
      item instanceof Map ? [Buffer.from(`40000 ${name}\0`), hash(item)] :
        [Buffer.from(`${item.executable ? '100755' : '100644'} ${name}\0`), gitHash('blob', item.blob)])));
  }

  return hash(tree).toString('hex');
}

export function readPinnedArchive(compressed, commit, subtree) {
  if (![commit, subtree].every(value => typeof value === 'string' && sha.test(value))) throw Error('Invalid Git pin');
  if (compressed.length > maxArchive) throw Error('Compressed archive exceeds byte budget');
  const tar = gunzipSync(compressed, { maxOutputLength: 64 * 1024 * 1024 });
  const prefix = `MOSUL-HERITAGE-STORE-${commit}/stamp-protocol/`;
  const entries = [];
  let bytes = 0;
  let terminated = false;
  for (let offset = 0; offset + blockSize <= tar.length;) {
    const header = tar.subarray(offset, offset + blockSize);
    if (header.every(value => value === 0)) {
      terminated = tar.length >= offset + blockSize * 2 && tar.subarray(offset).every(value => value === 0);
      break;
    }
    const sum = header.reduce((total, value, i) => total + (i >= 148 && i < 156 ? 32 : value), 0);
    if (octal(header.subarray(148, 156)) !== sum || field(header.subarray(257, 263)) !== 'ustar') {
      throw Error('Invalid TAR header');
    }
    const size = octal(header.subarray(124, 136));
    const start = offset + blockSize;
    offset = start + Math.ceil(size / blockSize) * blockSize;
    if (offset > tar.length) throw Error('Truncated TAR entry');
    const kind = String.fromCharCode(header[156]);
    const folder = field(header.subarray(345, 500));
    const name = (folder ? folder + '/' : '') + field(header.subarray(0, 100));
    if (kind === 'g') continue; // Git archive commit metadata is never interpreted.
    if (!['0', '5'].includes(kind)) throw Error('Unsupported TAR entry type');
    if (kind === '5' || !name.startsWith(prefix)) continue;
    const path = name.slice(prefix.length);
    const segments = path.split('/');
    if (segments.length > 30 || !segments.every(part =>
        /^[-.\w]+$/.test(part) && !['.', '..', '.git'].includes(part.toLowerCase()))) throw Error('Invalid archive path');
    bytes += size;
    if (size > 4 * 1024 * 1024 || bytes > 32 * 1024 * 1024 || entries.length >= 2000) {
      throw Error('Archive subtree exceeds resource budget');
    }
    entries.push({ path, blob: tar.subarray(start, start + size), executable: Boolean(octal(header.subarray(100, 108)) & 0o111) });
  }
  if (!terminated || !entries.length || hashTree(entries) !== subtree) throw Error('Pinned archive subtree mismatch');
  return entries;
}

export async function restoreFromArchive({ commit, subtree, destination }) {
  if (![commit, subtree].every(value => typeof value === 'string' && sha.test(value))) throw Error('Invalid Git pin');
  const url = `https://codeload.github.com/mosulonsol-max/MOSUL-HERITAGE-STORE/tar.gz/${commit}`;
  let archive;
  try {
    ({ stdout: archive } = await curl('curl', ['--disable', '--fail', '--silent', '--proto', '=https',
      '--retry', '2', '--retry-max-time', '32', '--max-time', '12', '--max-filesize', String(maxArchive), url],
    { encoding: 'buffer', timeout: 46_000, maxBuffer: maxArchive }));
  } catch {
    throw new ArchiveUnavailable('GitHub archive transport unavailable or over budget');
  }
  const entries = readPinnedArchive(archive, commit, subtree);
  for (const { path, blob, executable } of entries) {
    const filename = join(destination, path);
    await mkdir(dirname(filename), { recursive: true });
    await writeFile(filename, blob, { flag: 'wx', mode: executable ? 0o755 : 0o644 });
  }
  return entries.length;
}
