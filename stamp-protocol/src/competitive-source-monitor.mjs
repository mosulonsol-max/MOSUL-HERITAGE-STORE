import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';

const curl = promisify(execFile);
const prefixLimit = 65_536;
const maxResponse = 512 * 1024;
const accept = 'text/html,application/json;q=0.9,*/*;q=0.1';

function permitted(value) {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port;
}

function acceptedResponse(status, contentType, content) {
  return [200, 206].includes(status) && content.length > 0 &&
    /^(text\/(html|plain|markdown)|application\/(json|octet-stream))(?:$|;)/i.test(contentType) &&
    !/^\s*(?:(?:<!doctype html>|<html[^>]*>)\s*)?<head[^>]*>\s*<title>\s*(?:just a moment|access denied|checking your browser|request blocked)/i
      .test(content.subarray(0, 2048).toString('utf8'));
}

export async function nativeSource(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3500), redirect: 'error',
      headers: { accept, 'accept-encoding': 'identity' } });
    if (![200, 206].includes(response.status) || !response.body) return null;
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      while (length < prefixLimit) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = value.subarray(0, prefixLimit - length);
        chunks.push(chunk);
        length += chunk.length;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return { status: response.status, media: response.headers.get('content-type') ?? '',
      content: Buffer.concat(chunks), lastModified: response.headers.get('last-modified') };
  } catch {
    return null;
  }
}

export async function httpsSource(url) {
  try {
    // Use the environment's authorized HTTPS transport. Do not follow redirects.
    const { stdout } = await curl('curl', ['--disable', '--silent', '--fail', '--proto', '=https',
      '--max-time', '5', '--max-filesize', String(maxResponse), '--range', '0-65535',
      '--header', 'Accept: ' + accept, '--header', 'Accept-Encoding: identity',
      '--write-out', '\n%{http_code}\n%{content_type}', url],
    { encoding: 'buffer', maxBuffer: maxResponse + 1024, timeout: 6000 });
    const mediaStart = stdout.lastIndexOf(10);
    const statusStart = stdout.lastIndexOf(10, mediaStart - 1);
    return { status: Number(stdout.subarray(statusStart + 1, mediaStart).toString()),
      media: stdout.subarray(mediaStart + 1).toString(), content: stdout.subarray(0, statusStart) };
  } catch {
    return null;
  }
}

export async function observeSource(source, previous, transports = [
  ['fetch', nativeSource], ['https', httpsSource],
]) {
  const urls = [...new Set([source.url, ...(source.alternatives ?? [])])];
  const markers = source.markers ?? [];
  if (urls.length > 3 || !urls.every(permitted) || !Array.isArray(markers) || markers.length > 12 ||
      markers.some(marker => typeof marker !== 'string' || !/^[a-z0-9 ._-]{2,40}$/i.test(marker))) {
    throw Error('Invalid approved source configuration');
  }
  const attempts = [];
  for (const [index, url] of urls.entries()) {
    for (const [transport, load] of transports) {
      const result = await load(url);
      const passed = Boolean(result && acceptedResponse(result.status, result.media, result.content));
      attempts.push({ url, transport, passed, ...(result?.status && { httpStatus: result.status }) });
      if (!passed) continue;
      const content = result.content.subarray(0, prefixLimit);
      const prefixSha256 = createHash('sha256').update(content).digest('hex');
      const prior = previous.get(url);
      const document = content.toString('utf8').toLowerCase();
      const observedMarkers = markers.filter(marker => document.includes(marker.toLowerCase()));
      const markerDelta = Array.isArray(prior?.observedMarkers) ? {
        gained: observedMarkers.filter(marker => !prior.observedMarkers.includes(marker)),
        missing: prior.observedMarkers.filter(marker => markers.includes(marker) && !observedMarkers.includes(marker)),
      } : null;
      const lastModified = Date.parse(result.lastModified ?? '');
      return { id: source.id, url, status: prior ? (prior.prefixSha256 === prefixSha256 ? 'unchanged' : 'changed') : 'observed',
        observedAt: new Date().toISOString(), prefixSha256, bytes: content.length,
        lastModified: Number.isFinite(lastModified) ? new Date(lastModified).toISOString() : null,
        transport, alternate: index > 0, observedMarkers, markerDelta, attempts };
    }
  }
  return { id: source.id, url: source.url, status: 'unavailable', attempts };
}

export function sourceCoverage(enabled, observations) {
  if (!enabled) return { status: 'not-run', monitored: 0, observed: 0, unavailable: 0 };
  const observed = observations.filter(item => item.status !== 'unavailable').length;
  return { status: observed === observations.length && observed > 0 ? 'complete' : observed > 0 ? 'partial' : 'unavailable',
    monitored: observations.length, observed, unavailable: observations.length - observed,
    viaAlternate: observations.filter(item => item.alternate).length,
    viaHttpsFallback: observations.filter(item => item.transport === 'https').length };
}
