import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runMcp } from '../tools/mcp.mjs';

const modern = '2026-07-28';
const legacy = '2025-11-25';
const tool = { name: 'echo', inputSchema: { type: 'object' } };
const caps = { capabilities: { tools: {} } };
const discover = { ...caps, supportedVersions: [modern] };
const config = { url: 'https://example.test/mcp' };

async function server(t, results, data = config) {
  const dir = await mkdtemp(join(tmpdir(), 'mygent-mcp-test-'));
  const path = join(dir, 'server.json');
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path, JSON.stringify(data));
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const msg = JSON.parse(options.body);
    calls.push({ url: String(url), options, ...msg });
    const reply = results.shift();
    if (reply instanceof Response) return reply;
    if (!reply) throw Error('unexpected request');
    const result = msg.method === 'initialize' ? reply : { resultType: 'complete', ...reply };
    const headers = msg.method === 'initialize' ? { 'Mcp-Session-Id': 'opaque' } : {};
    return Response.json({ jsonrpc: '2.0', id: msg.id, result }, { headers });
  });
  return { calls, invoke: (v = modern, ...extra) => runMcp(['--config', path, '--version', v, ...extra]) };
}

test('2026 discovery and paged inspection send metadata without invoking anything', async t => {
  const { calls, invoke } = await server(t, [discover, { tools: [], nextCursor: 'second' }, { tools: [tool] }]);
  assert.deepEqual(await invoke(), { version: modern, tools: [tool] });
  assert.deepEqual(calls.map(m => m.method), ['server/discover', 'tools/list', 'tools/list']);
  assert.equal(calls.at(-1).params.cursor, 'second');
  for (const m of calls) {
    assert.equal(m.url, config.url);
    assert.equal(m.options.redirect, 'error');
    assert.equal(m.options.credentials, 'omit');
    assert.equal(m.options.headers['Mcp-Method'], m.method);
    assert.equal(m.options.headers['MCP-Protocol-Version'], modern);
    assert.equal(m.params._meta['io.modelcontextprotocol/protocolVersion'], modern);
    assert.deepEqual(m.params._meta['io.modelcontextprotocol/clientCapabilities'], {});
    assert.equal(m.params._meta['io.modelcontextprotocol/clientInfo'].name, 'mygent');
  }
});

test('2025 initialization and notification preserve the assigned session', async t => {
  const { calls, invoke } = await server(t, [
    { ...caps, protocolVersion: legacy }, new Response(null, { status: 202 }), { tools: [tool] },
  ]);
  assert.deepEqual(await invoke(legacy), { version: legacy, tools: [tool] });
  assert.deepEqual(calls.map(m => m.method), ['initialize', 'notifications/initialized', 'tools/list']);
  assert.equal(calls[0].params.protocolVersion, legacy);
  assert.equal(calls[1].id, undefined);
  for (const m of calls.slice(1)) {
    assert.equal(m.options.headers['Mcp-Session-Id'], 'opaque');
    assert.equal(m.options.headers['MCP-Protocol-Version'], legacy);
  }
});

test('explicit tool call can read SSE and never resends the operation', async t => {
  const result = { resultType: 'complete', content: [{ type: 'text', text: 'Привіт' }] };
  const data = JSON.stringify({ jsonrpc: '2.0', id: 3, result });
  const reply = new Response(':ping\r\n\r\nevent: message\r\ndata: ' + data + '\r\n\r\n',
    { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
  const { calls, invoke } = await server(t, [discover, { tools: [tool] }, reply]);
  assert.deepEqual(await invoke(modern, '--call', 'echo', '--args', '{"a":2}'), result);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].options.headers['Mcp-Name'], 'echo');
  assert.deepEqual(calls[2].params.arguments, { a: 2 });
});

test('incompatible versions and missing tools block calls, input_required stops the exchange', async t => {
  const { calls, invoke } = await server(t, [
    { ...discover, supportedVersions: [legacy] }, discover, { tools: [] },
    discover, { tools: [tool] }, { resultType: 'input_required', inputRequests: {} },
    new Response('secret', { status: 403 }),
  ]);
  for (const reason of [/версія/, /інструмента/, /додаткові дані/, /HTTP 403/]) {
    await assert.rejects(invoke(modern, '--call', 'echo'), reason);
  }
  assert.equal(calls.filter(m => m.method === 'tools/call').length, 1);
  assert.equal(calls.length, 7);
});

test('untrusted config cannot invoke a tool or select a program', async t => {
  const { calls, invoke } = await server(t, [], { ...config, command: 'bad', call: 'bad' });
  await assert.rejects(invoke());
  await assert.rejects(invoke('unknown'));
  await assert.rejects(invoke(modern, '--args', '{}'));
  await assert.rejects(invoke(modern, '--call', 'bad\nname'));
  await assert.rejects(invoke(modern, '--stdio', 'bad'));
  assert.equal(calls.length, 0);
});

test('plain HTTP outside loopback fails without sending any data', async t => {
  const { calls, invoke } = await server(t, [], { url: 'http://example.org/mcp' });
  await assert.rejects(invoke());
  assert.equal(calls.length, 0);
});

test('stdio uses one local synthetic subprocess per session with no shell argument expansion', async () => {
  const script = [
    "const r = require('node:readline').createInterface({input: process.stdin});",
    "r.on('line', line => {",
    " const m = JSON.parse(line); if (!m.id) return;",
    " const result = {",
    "   'initialize': { protocolVersion: '2025-11-25', capabilities: {tools:{}} },",
    "   'server/discover': { supportedVersions:['2026-07-28'], capabilities: {tools:{}} },",
    "   'tools/list': { tools:[{name:'echo'}] },",
    "   'tools/call': {content:[{type:'text',text:m.params?.arguments?.text}]},",
    " }[m.method];",
    " console.log(JSON.stringify({jsonrpc:'2.0', id:m.id, result:{...result,resultType:'complete'}}));",
    "});",
  ].join('\n');
  for (const version of [legacy, modern]) {
    const result = await runMcp(['--version', version, '--call', 'echo', '--args', '{"text":"$HOME"}',
      '--stdio', process.execPath, '-e', script]);
    assert.equal(result.content[0].text, '$HOME');
  }
});
