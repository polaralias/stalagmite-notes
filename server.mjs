import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repo, initSubduction } from '@automerge/automerge-repo';
import { WebSocketServerAdapter } from '@automerge/automerge-repo-network-websocket';
import { NodeFSStorageAdapter } from '@automerge/automerge-repo-storage-nodefs';
import { WebSocketServer } from 'ws';
import { serveMcp } from './mcp.mjs';
import { openVault } from './vault.mjs';
import { z } from 'zod';

const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const types = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm'
};
const captureInput = z.object({
  requestId: z.uuid(),
  kind: z.enum(['input', 'knowledge']),
  title: z.string().trim().min(1).max(180),
  markdown: z.string().min(1).max(64 * 1024),
  folder: z.string().max(240).optional()
});

async function capture(request, response, vault) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    response.writeHead(415);
    return response.end();
  }
  let size = 0;
  const parts = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 400 * 1024) {
      response.writeHead(413, { Connection: 'close' });
      return response.end();
    }
    parts.push(chunk);
  }
  let record;
  try {
    const { kind, ...write } = captureInput.parse(JSON.parse(Buffer.concat(parts)));
    record = await vault.deposit(kind, write);
  } catch (error) {
    response.writeHead(400, { 'Content-Type': 'application/json' });
    return response.end(JSON.stringify({ error: error instanceof z.ZodError ? 'Check the title, folder and note.' : error.message }));
  }
  response.writeHead(201, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(record));
}

export async function startServer({ relayDirectory, rawFile, rkeRecord, workspaceRoot, token, bridgeOptions = {}, pollMs = 300, port = 0 }) {
  if (workspaceRoot && !token) throw new Error('Workspace requires an MCP token');
  await initSubduction();
  const sockets = new WebSocketServer({ noServer: true });
  const repo = new Repo({
    network: [new WebSocketServerAdapter(sockets)],
    storage: new NodeFSStorageAdapter(relayDirectory)
  });
  const vault = workspaceRoot ? await openVault({ ...bridgeOptions, root: workspaceRoot, repo }) : undefined;
  const rawPath = '/originals/fixture.png';
  const rawDigest = rawFile && createHash('sha256').update(await readFile(rawFile)).digest('hex');
  const assets = await readdir(join(dist, 'assets'));
  const staticFiles = new Map([['/', 'index.html'], ['/sw.js', 'sw.js'], ['/manifest.webmanifest', 'manifest.webmanifest']]);
  for (const size of [192, 512]) staticFiles.set('/icon-' + size + '.png', 'icon-' + size + '.png');
  for (const asset of assets) staticFiles.set('/assets/' + asset, 'assets/' + asset);
  let rootUrl;
  let origin;
  let scanError;
  let scanning;
  const tick = () => {
    if (!scanning && vault) {
      scanning = vault.scan().then(() => { scanError = undefined; }).catch(error => {
        scanError = 'File sync needs attention (' + (error.code ?? 'bridge error') + ')';
      }).finally(() => { scanning = undefined; });
    }
  };
  const json = (response, value) => {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  };

  const http = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host ||
      (request.headers.origin && request.headers.origin !== origin)) {
      response.writeHead(403);
      return response.end();
    }
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const { pathname } = new URL(request.url, 'http://localhost');
    try {
      if (pathname === '/offline-assets.json') return json(response, ['/', ...assets.map(asset => '/assets/' + asset)]);
      if (vault && pathname === '/mcp') return await serveMcp(request, response, { vault, token });
      if (vault && pathname === '/capture' && request.method === 'POST' && request.headers.origin === origin) {
        return await capture(request, response, vault);
      }
      if (vault && pathname === '/workspace.json') {
        const id = new URL(request.url, origin).searchParams.get('id');
        const notes = vault.list('knowledge');
        const note = id ? notes.find(record => record.id === id) : notes[0];
        const sources = note?.links.map(link => vault.get(link)) ?? [];
        const recoveries = (await vault.recoveries())
          .filter(item => item.recordId === note?.id)
          .map(item => ({ href: '/recovery/' + item.id }));
        return json(response, { notes, note, sources, records: vault.list(), rkeRecord, recoveries, scanError });
      }
      const recordPath = /^\/records\/([a-f0-9-]{36})$/.exec(pathname);
      if (vault && recordPath) {
        const record = [...vault.list('raw'), ...vault.list('input')].find(item => item.id === recordPath[1]);
        if (!record) {
          response.writeHead(404);
          return response.end();
        }
        const value = await vault.bytes(record.id);
        response.writeHead(200, {
          'Content-Type': record.mime || 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="' + record.id + (record.kind === 'input' ? '.md' : '.bin') + '"',
          'Cache-Control': 'no-store'
        });
        return response.end(value.bytes);
      }
      const recoveryPath = /^\/recovery\/([a-f0-9-]{36})$/.exec(pathname);
      if (vault && recoveryPath) {
        const item = (await vault.recoveries()).find(value => value.id === recoveryPath[1]);
        if (!item) {
          response.writeHead(404);
          return response.end();
        }
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return response.end(item.bytes);
      }
      if (pathname === '/workspace.json') return json(response, { rootUrl, rawPath, rawDigest, rkeRecord });
      if (rawFile && pathname === rawPath) {
        const raw = await readFile(rawFile);
        response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': raw.length });
        return response.end(raw);
      }
      const file = staticFiles.get(pathname);
      if (!file) {
        response.writeHead(404);
        return response.end();
      }
      response.writeHead(200, { 'Content-Type': types[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' });
      response.end(await readFile(join(dist, file)));
    } catch (error) {
      response.destroy(error);
    }
  });
  http.on('upgrade', (request, socket, head) => {
    if (request.url !== '/repo' || request.headers.host !== new URL(origin).host ||
      (request.headers.origin && request.headers.origin !== origin)) return socket.destroy();
    sockets.handleUpgrade(request, socket, head, client => sockets.emit('connection', client, request));
  });
  await new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + http.address().port;
  const timer = vault && pollMs > 0 ? setInterval(tick, pollMs) : undefined;
  tick();
  return {
    origin,
    vault,
    relayUrl: origin.replace('http:', 'ws:') + '/repo',
    setRoot(url) { rootUrl = url; },
    async directoryHandle() { return repo.find(rootUrl); },
    async noteHandle() {
      const root = await repo.find(rootUrl);
      return repo.find(root.doc()['note.md']);
    },
    async close() {
      clearInterval(timer);
      await scanning;
      for (const client of sockets.clients) client.terminate();
      await repo.shutdown();
      await new Promise(resolve => http.close(resolve));
    }
  };
}
