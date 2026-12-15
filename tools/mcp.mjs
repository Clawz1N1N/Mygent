import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const modern = '2026-07-28';
const legacy = '2025-11-25';
const clientInfo = { name: 'mygent', version: '0.1.0' };
const usage = [
  'node tools/mcp.mjs --version 2026-07-28 --config server.json',
  'node tools/mcp.mjs --version 2025-11-25 --stdio <програма> [аргументи…]',
  'Типова дія — tools/list. Для виклику додайте --call NAME --args JSON перед --stdio.',
  'Файл HTTP містить тільки {"url":"https://example.org/mcp"}.',
].join('\n');
class McpError extends Error {}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

async function* frames(stream, mode) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.byteLength;
    if (bytes > 4 * 1024 * 1024) throw new McpError('Перевищено ліміт відповіді MCP.');
    buffer += decoder.decode(chunk, { stream: true });
    if (mode === 'json') continue;
    const parts = buffer.split(mode === 'sse' ? /\r?\n\r?\n/ : /\r?\n/);
    buffer = parts.pop();
    for (const part of parts) {
      const data = mode === 'sse' ? part.split(/\r?\n/).filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart()).join('\n') : part;
      if (data.trim()) yield JSON.parse(data);
    }
  }
  buffer += decoder.decode();
  if (mode === 'json') yield JSON.parse(buffer);
}

async function response(iterator, id) {
  while (true) {
    const { done, value: msg } = await iterator.next();
    if (done || msg?.jsonrpc !== '2.0') throw new McpError('Неповна відповідь MCP.');
    if (msg.method && msg.id === undefined) continue;
    if (msg.method || msg.id !== id) throw new McpError('Неочікуваний запит чи ID відповіді MCP.');
    if (msg.error || !object(msg.result)) throw new McpError('Сервер відхилив запит MCP.');
    return msg.result;
  }
}

function stdio(command, signal) {
  const env = {};
  for (const key of ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'LANG']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = spawn(command[0], command.slice(1), {
    shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env, signal,
  });
  const close = () => {
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill();
  };
  child.on('error', close);
  child.stdin.on('error', close);
  const lines = frames(child.stdout, 'stdio');
  return {
    close,
    async send(msg) {
      child.stdin.write(JSON.stringify(msg) + '\n');
      if (msg.id !== undefined) return response(lines, msg.id);
    },
  };
}

function http(raw, version, signal) {
  const url = new URL(raw);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
      url.username || url.password || url.hash || url.search) {
    throw new McpError('Потрібен HTTPS або локальний HTTP без облікових даних і параметрів.');
  }
  let session;
  return {
    async send(msg) {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
      if (version === modern) {
        headers['Mcp-Method'] = msg.method;
        if (msg.method === 'tools/call') headers['Mcp-Name'] = msg.params.name;
      }
      if (msg.method !== 'initialize') headers['MCP-Protocol-Version'] = version;
      if (session) headers['Mcp-Session-Id'] = session;
      const result = await fetch(url, {
        method: 'POST', body: JSON.stringify(msg), headers, signal,
        credentials: 'omit', redirect: 'error', cache: 'no-store',
      });
      if (!result.ok || msg.id === undefined) {
        await result.body?.cancel();
        if (!result.ok) throw new McpError('Помилка MCP HTTP ' + result.status + '.');
        return;
      }
      if (msg.method === 'initialize') session = result.headers.get('mcp-session-id');
      const mime = result.headers.get('content-type')?.split(';')[0].trim();
      if (!['application/json', 'text/event-stream'].includes(mime)) {
        await result.body?.cancel();
        throw new McpError('Непідтриманий формат відповіді MCP.');
      }
      const lines = frames(result.body, mime === 'application/json' ? 'json' : 'sse');
      try { return await response(lines, msg.id); }
      finally { await lines.return(); }
    },
  };
}

async function exchange(transport, version, call, args) {
  let id = 0;
  async function request(method, params = {}) {
    if (version === modern) params._meta = {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientInfo': clientInfo,
      'io.modelcontextprotocol/clientCapabilities': {},
    };
    const result = await transport.send({ jsonrpc: '2.0', id: ++id, method, params });
    if (result.resultType === 'input_required') throw new McpError('Сервер запитує додаткові дані. Повтор вимкнено.');
    if (version === modern && result.resultType !== 'complete') throw new McpError('Непідтриманий resultType MCP.');
    return result;
  }
  let server;
  if (version === legacy) {
    server = await request('initialize', { protocolVersion: version, capabilities: {}, clientInfo });
    if (server.protocolVersion !== version) throw new McpError('Несумісна версія MCP.');
    await transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  } else {
    server = await request('server/discover');
    if (!Array.isArray(server.supportedVersions) || !server.supportedVersions.includes(version)) {
      throw new McpError('Несумісна версія MCP.');
    }
  }
  if (!object(server.capabilities?.tools)) throw new McpError('Сервер не оголосив інструментів.');
  const tools = [];
  let cursor;
  for (let page = 0; page < 16; page++) {
    const list = await request('tools/list', cursor ? { cursor } : {});
    if (!Array.isArray(list.tools) || list.tools.some(tool => typeof tool?.name !== 'string')) {
      throw new McpError('Некоректний список інструментів.');
    }
    tools.push(...list.tools);
    cursor = list.nextCursor;
    if (cursor === undefined) break;
    if (typeof cursor !== 'string' || !cursor) throw new McpError('Некоректний курсор MCP.');
  }
  if (cursor) throw new McpError('Перевищено ліміт сторінок MCP.');
  if (!call) return { version, tools };
  if (tools.filter(t => t.name === call).length !== 1) throw new McpError('Виберіть одну доступну назву інструмента.');
  return request('tools/call', { name: call, arguments: args });
}

export async function runMcp(argv) {
  if (argv.length === 1 && argv[0] === '--help') return usage;
  let transport;
  try {
    const pos = argv.indexOf('--stdio');
    const command = pos < 0 ? null : argv.slice(pos + 1);
    const { values } = parseArgs({
      args: command ? argv.slice(0, pos) : argv, strict: true,
      options: { version: { type: 'string' }, config: { type: 'string' },
        call: { type: 'string' }, args: { type: 'string' } },
    });
    const { version, config, call } = values;
    if (![legacy, modern].includes(version) || Boolean(config) === Boolean(command) ||
        (command && !command[0]) || (values.args !== undefined && !call) ||
        (call !== undefined && !/^[A-Za-z0-9_.-]{1,128}$/.test(call))) throw new McpError(usage);
    const args = JSON.parse(values.args ?? '{}');
    if (!object(args)) throw new McpError('Аргументи мають бути об’єктом JSON.');
    const signal = AbortSignal.timeout(60_000);
    if (config) {
      const data = JSON.parse(await readFile(config, { encoding: 'utf8', signal }));
      if (typeof data?.url !== 'string' || Object.keys(data).length !== 1) throw new McpError(usage);
      transport = http(data.url, version, signal);
    } else {
      transport = stdio(command, signal);
    }
    return await exchange(transport, version, call, args);
  } catch (error) {
    if (error instanceof McpError) throw error;
    throw new McpError('Помилка MCP. Перевірте параметри, транспорт і доступність сервера.');
  } finally {
    transport?.close?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runMcp(process.argv.slice(2)).then(result => {
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
    if (result.isError === true) process.exitCode = 1;
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
