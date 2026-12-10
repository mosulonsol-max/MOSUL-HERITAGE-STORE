import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const slug = 'mosulonsol-max/MOSUL-HERITAGE-STORE';
const sha = /^[0-9a-f]{40}$/;
const maxBytes = 2 * 1024 * 1024;

const curl = promisify(execFile);

async function fetchBytes(url, request) {
  if (!request) {
    // Use the environment's permitted HTTPS transport, with no config file or redirects.
    try {
      const { stdout } = await curl('curl', ['--disable', '--fail', '--silent', '--proto', '=https',
        '--retry', '2', '--retry-max-time', '22', '--max-time', '8', '--max-filesize', String(maxBytes), url],
        { encoding: 'buffer', timeout: 32_000, maxBuffer: maxBytes });
      return stdout;
    } catch {
      throw Error('GitHub HTTPS source unavailable or over budget');
    }
  }
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(8_000) });
  if (!response.ok || !response.body) throw Error('GitHub source unavailable: HTTP ' + response.status);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.length;
      if (size > maxBytes) throw Error('GitHub response exceeds byte budget');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
}

export async function restoreFromGitHub({ commit, subtree, destination, request }) {
  if (![commit, subtree].every(value => typeof value === 'string' && sha.test(value))) throw Error('Invalid Git pin');
  const api = 'https://api.github.com/repos/' + slug + '/git/';
  const getJson = async path => JSON.parse(await fetchBytes(api + path, request));
  const pinned = await getJson('commits/' + commit);
  if (pinned.sha !== commit || !sha.test(pinned.tree?.sha ?? '')) throw Error('GitHub commit mismatch');
  const root = await getJson('trees/' + pinned.tree.sha);
  if (root.sha !== pinned.tree.sha || root.truncated !== false ||
      !root.tree?.some(row => row.path === 'stamp-protocol' && row.type === 'tree' && row.sha === subtree)) {
    throw Error('GitHub repository tree mismatch');
  }
  const scoped = await getJson('trees/' + subtree + '?recursive=1');
  if (scoped.sha !== subtree || scoped.truncated !== false || !Array.isArray(scoped.tree) ||
      scoped.tree.length < 1 || scoped.tree.length > 500) throw Error('GitHub subtree incomplete');
  const names = new Set();
  for (const row of scoped.tree) {
    if (typeof row.path !== 'string' || !row.path.split('/').every(part =>
      /^[-.\w]+$/.test(part) && !['.', '..', '.git'].includes(part.toLowerCase())) ||
        (!['100644', '100755'].includes(row.mode) && !(row.type === 'tree' && row.mode === '040000')) ||
        !['tree', 'blob'].includes(row.type) || !sha.test(row.sha ?? '') || names.has(row.path)) {
      throw Error('Invalid GitHub tree entry');
    }
    names.add(row.path);
  }
  const files = scoped.tree.filter(row => row.type === 'blob');
  if (!files.length || files.some(row => !Number.isSafeInteger(row.size) || row.size < 0 || row.size > maxBytes) ||
      files.reduce((sum, row) => sum + row.size, 0) > 16 * 1024 * 1024) throw Error('GitHub subtree exceeds file budget');

  const raw = `https://raw.githubusercontent.com/${slug}/${commit}/stamp-protocol/`;
  let width = 4;
  for (let i = 0; i < files.length;) {
    const started = performance.now();
    const batch = await Promise.allSettled(files.slice(i, i + width).map(async row => {
      const contents = await fetchBytes(raw + row.path, request);
      const fingerprint = createHash('sha1').update(`blob ${contents.length}\0`).update(contents).digest('hex');
      if (row.size !== contents.length || row.sha !== fingerprint) throw Error('GitHub blob mismatch');
      const path = join(destination, row.path);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents, { flag: 'wx', mode: row.mode === '100755' ? 0o755 : 0o644 });
    }));
    const failed = batch.find(item => item.status === 'rejected');
    if (failed) throw failed.reason;
    i += batch.length;
    const elapsed = performance.now() - started;
    if (elapsed > 2000) width = Math.max(2, Math.floor(width / 2));
    else if (elapsed < 1000) width = Math.min(8, width + 1);
  }
  return files.length;
}
