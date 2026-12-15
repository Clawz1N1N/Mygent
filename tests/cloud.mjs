import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudTargets, transfer } from '../apps/web/cloud.js';
import { encrypt, decrypt } from '../apps/web/backup.js';

const snapshot = { version: 1, chats: [{ title: 'приватно', updated: 1, messages: [] }] };
const password = 'тестовий-пароль';
const body = await encrypt(snapshot, password);

function setup(t, replies) {
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return () => mock.mock.calls.map(({ arguments: [url, options] }) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.credentials, 'omit');
    assert.doesNotMatch(options.body || '', /приватно|тестовий-пароль/);
    return { url: String(url), ...options };
  });
}

test('WebDAV and NAS round trip an encrypted Mygent archive', async t => {
  const check = setup(t, [new Response(), new Response(body), new Response(), new Response(body)]);
  for (const target of ['webdav', 'custom']) {
    const options = { target, token: 'secret', url: 'https://example.test/a.json' };
    await transfer({ ...options, action: 'put', body });
    const raw = await transfer({ ...options, action: 'get' });
    assert.deepEqual(await decrypt(raw, password), snapshot);
  }
  const calls = check();
  assert.deepEqual(calls.map(c => c.method), ['PUT', 'GET', 'PUT', 'GET']);
  for (const call of calls) assert.equal(call.headers.Authorization, 'Bearer secret');
  assert.equal(calls[0].body, body);
  assert.equal(calls[1].body, undefined);
});

test('S3 uses the exact presigned URL and no credential header', async t => {
  const check = setup(t, [new Response(), new Response(body)]);
  const url = 'https://bucket.test/a.json?X-Amz-Signature=abc%2B123';
  for (const action of ['put', 'get']) await transfer({ target: 's3', url, action, body });
  for (const call of check()) {
    assert.equal(call.url, url);
    assert.ok(!call.headers.Authorization);
  }
});

test('Google Drive supports new uploads, replacement and download by file ID', async t => {
  const location = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=session';
  const start = () => new Response(null, { headers: { location } });
  const result = () => Response.json({ id: 'file-1' });
  const check = setup(t, [start(), result(), start(), result(), new Response(body)]);
  const base = { target: 'google', action: 'put', token: 'secret', body };
  assert.match(await transfer(base), /file-1/);
  await transfer({ ...base, url: 'file-1' });
  assert.equal(await transfer({ ...base, action: 'get', url: 'file-1' }), body);
  const calls = check();
  assert.deepEqual(calls.map(c => c.method), ['POST', 'PUT', 'PATCH', 'PUT', 'GET']);
  assert.equal(JSON.parse(calls[0].body).name, 'mygent.json');
  assert.equal(calls[1].body, body);
  assert.equal(calls[4].url, 'https://www.googleapis.com/drive/v3/files/file-1?alt=media');
});

test('OneDrive omits the Graph access token from file downloads', async t => {
  const signed = 'https://company.sharepoint.com/download?id=secret';
  const check = setup(t, [new Response(), Response.json({ '@microsoft.graph.downloadUrl': signed }), new Response(body)]);
  const options = { target: 'onedrive', token: 'secret' };
  await transfer({ ...options, action: 'put', body });
  assert.equal(await transfer({ ...options, action: 'get' }), body);
  const calls = check();
  assert.equal(calls[0].url, 'https://graph.microsoft.com/v1.0/me/drive/root:/mygent.json:/content');
  assert.equal(calls[1].headers.Authorization, 'Bearer secret');
  assert.equal(calls[2].url, signed);
  assert.equal(calls[2].headers.Authorization, undefined);
});

test('Dropbox encodes non-ASCII file names in API arguments', async t => {
  const check = setup(t, [new Response(), new Response(body)]);
  const options = { target: 'dropbox', token: 'secret', filename: 'чат.json' };
  await transfer({ ...options, action: 'put', body });
  assert.equal(await transfer({ ...options, action: 'get' }), body);
  for (const call of check()) {
    assert.equal(call.method, 'POST');
    const header = call.headers['Dropbox-API-Arg'];
    assert.doesNotMatch(header, /чат/);
    assert.equal(JSON.parse(header).path, '/чат.json');
  }
});

test('invalid operations, plaintext, secrets in URLs and oversized data never leave the browser', async t => {
  const check = setup(t, []);
  assert.equal(cloudTargets.length, 6);
  const base = { target: 'custom', action: 'put', url: 'https://example.org/x', body };
  for (const change of [{ action: 'delete' }, { target: 'unknown' }, { url: 'http://example.org/x' },
    { url: 'https://secret@localhost/x' }, { target: 's3', token: 'secret' },
    { target: 'google', token: 'secret' }, { target: 'onedrive', token: 'secret' },
    { body: JSON.stringify(snapshot) }, { body: JSON.stringify({ ...JSON.parse(body), extra: 'private' }) },
    { body: 'x'.repeat(8 * 1024 * 1024 + 1) }, { filename: '../backup.json' }, { signal: AbortSignal.abort() }]) {
    await assert.rejects(transfer({ ...base, ...change }));
  }
  assert.equal(check().length, 0);
});

test('malicious upload and download URLs fail closed, failures are redacted', async t => {
  const bad = 'https://bad.test/secret';
  const check = setup(t, [
    new Response(null, { headers: { location: bad } }),
    Response.json({ '@microsoft.graph.downloadUrl': bad }),
    new Response('secret', { status: 403 }), Error('secret'), new Response('secret'),
    new Response('secret', { headers: { 'content-length': '9000000' } }),
  ]);
  const base = { token: 'secret', target: 'webdav', action: 'get', url: bad };
  for (const change of [{ target: 'google', url: '', action: 'put', body },
    { target: 'onedrive', url: '' }, {}, {}, {}, {}]) {
    await assert.rejects(transfer({ ...base, ...change }), err => !err.message.includes('secret'));
  }
  assert.equal(check().length, 6);
});
