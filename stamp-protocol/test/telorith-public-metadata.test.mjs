import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createQstampServer } from '../src/server.mjs';

test('TELORITH public wallet metadata and PNG are served without credentials', async () => {
  const server = createQstampServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const response = await fetch(base + '/telorith/metadata.json');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    const metadata = await response.json();
    assert.equal(metadata.name, 'TELORITH');
    assert.equal(metadata.symbol, 'TLRTH');
    assert.equal(metadata.image, 'https://qstamp-sandbox.onrender.com/telorith/mark.png');
    assert.equal(metadata.properties.files[0].uri, metadata.image);
    assert.equal(metadata.properties.files[0].type, 'image/png');
    const image = await fetch(base + new URL(metadata.image).pathname);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await image.arrayBuffer());
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
    assert.ok(bytes.readUInt32BE(16) >= 128);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
