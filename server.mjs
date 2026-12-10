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
import { hostedHttp, serveFeatureAction } from './hosted-http.mjs';
import { documentExtractor, startIntake } from './intake.mjs';
import { z } from 'zod';
import { workspaceApi } from './workspace-api.mjs';

const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const assetName = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
async function buildAssets() {
  const entries = await readdir(join(dist, 'assets'), { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  return entries.filter(entry => entry.isFile() && assetName.test(entry.name)).map(entry => entry.name);
}

const types = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm'
};
const captureInput = z.object({
  requestId: z.uuid(),
  kind: z.enum(['input', 'knowledge']),
  title: z.string().trim().min(1).max(180),
  markdown: z.string().min(1).max(64 * 1024),
  folder: z.string().max(240).optional(),
  sourceId: z.uuid().optional()
});

async function writeRecord(request, response, action, status = 200, maxSize = 400 * 1024) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    response.writeHead(415);
    return response.end();
  }
  let size = 0;
  const parts = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxSize) {
      response.writeHead(413, { Connection: 'close' });
      return response.end();
    }
    parts.push(chunk);
  }
  let record;
  try {
    record = await action(JSON.parse(Buffer.concat(parts)));
  } catch (error) {
    response.writeHead(400, { 'Content-Type': 'application/json' });
    return response.end(JSON.stringify({ error: error instanceof z.ZodError ? 'Check the title, folder and note.' : error.message }));
  }
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(record));
}

export async function startServer({ relayDirectory, rawFile, rkeRecord, workspaceRoot, token, bridgeOptions = {}, pollMs = 300,
  port = 0, bind = '127.0.0.1', hosted }) {
  if (workspaceRoot && !token && !hosted) throw new Error('Workspace requires a local demo MCP token');
  const publicOrigin = hosted && new URL(hosted.origin);
  await initSubduction();
  const sockets = new WebSocketServer({ noServer: true });
  const repo = new Repo({
    network: hosted ? [] : [new WebSocketServerAdapter(sockets)],
    storage: new NodeFSStorageAdapter(relayDirectory)
  });
  const vault = workspaceRoot ? await openVault({ ...bridgeOptions, root: workspaceRoot, repo,
    ...(hosted && { defaultOwner: hosted.accounts.bootstrapId, hostPaths: hosted.paths }) }) : undefined;
  const localExtractor = vault && !hosted ? documentExtractor({ tikaJar: process.env.TIKA_JAR }) : undefined;
  const localApi = localExtractor && workspaceApi(vault, undefined, { extractor: localExtractor, intake: 'images' });
  const hostedRequest = hosted && hostedHttp({ vault, accounts: hosted.accounts, origin: publicOrigin.origin,
    mcpEnabled: hosted.mcpEnabled, extractor: hosted.extractor, oauth: hosted.oauth, google: hosted.google });
  const rawPath = '/originals/fixture.png';
  const rawDigest = rawFile && createHash('sha256').update(await readFile(rawFile)).digest('hex');
  const staticFiles = new Map([['/', 'index.html'], ['/sw.js', 'sw.js'], ['/manifest.webmanifest', 'manifest.webmanifest']]);
  for (const size of [192, 512]) staticFiles.set('/icon-' + size + '.png', 'icon-' + size + '.png');
  for (const size of [32, 192, 512]) {
    const icon = `stalagmite-${size}.png`;
    staticFiles.set('/' + icon, icon);
  }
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
    if (request.headers.host !== (publicOrigin ?? new URL(origin)).host ||
      (!hosted &&
      (request.headers.origin && request.headers.origin !== origin))) {
      response.writeHead(403);
      return response.end();
    }
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(request.url, 'http://localhost');
      const { pathname } = url;
      if (pathname === '/offline-assets.json') {
        return json(response, ['/', ...(await buildAssets()).map(asset => '/assets/' + asset)]);
      }
      if (hostedRequest && await hostedRequest(request, response, url, scanError)) return;
      if (!hosted) {
      if (vault && pathname === '/mcp') return await serveMcp(request, response, { vault, token, api: localApi });
      if (localApi && pathname.startsWith('/api/') && (request.method === 'GET' || request.headers.origin === origin)) {
        try { if (await serveFeatureAction(request, response, pathname, localApi, url.searchParams)) return; }
        catch (error) {
          response.writeHead(error.status ?? (error.message === 'Record not found' ? 404 : 400),
            { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          return response.end(JSON.stringify({ error: error.code ? 'The workspace could not complete this operation.' : error.message }));
        }
      }
      if (vault && pathname === '/api/search' && request.method === 'GET') {
        return json(response, await workspaceApi(vault).search(Object.fromEntries(url.searchParams)));
      }
      if (vault && pathname === '/capture' && request.method === 'POST' && request.headers.origin === origin) {
        return await writeRecord(request, response, data => {
          const { kind, sourceId, ...write } = captureInput.parse(data);
          return vault.deposit(kind, { ...write, sourceIds: sourceId ? [sourceId] : [], existingFolder: true });
        }, 201);
      }
      if (vault && pathname === '/move' && request.method === 'POST' && request.headers.origin === origin) {
        return await writeRecord(request, response, data => {
          const { id, ...move } = z.object({
            id: z.uuid(), from: z.string().max(240), folder: z.string().max(240)
          }).parse(data);
          return vault.move(id, move);
        });
      }
      if (vault && pathname === '/restore-file' && request.method === 'POST' && request.headers.origin === origin) {
        return await writeRecord(request, response, data => vault.restoreFile(z.object({ id: z.uuid() }).parse(data).id));
      }
      if (vault && pathname === '/api/folders' && ['POST', 'DELETE'].includes(request.method) && request.headers.origin === origin) {
        const api = workspaceApi(vault);
        return await writeRecord(request, response, data => request.method === 'POST' ?
          api.createFolder(data.folder) : api.deleteFolder(data.folder));
      }
      if (vault && pathname === '/api/sources' && request.method === 'POST' && request.headers.origin === origin) {
        return await writeRecord(request, response, data => localApi.upload(data), 201, 48 * 1024 * 1024);
      }
      if (vault && pathname === '/workspace.json') {
        const id = new URL(request.url, origin).searchParams.get('id');
        const notes = vault.list('knowledge');
        const note = id ? notes.find(record => record.id === id) : notes[0];
        const sources = note?.links.map(link => vault.get(link)) ?? [];
        const recoveries = (await vault.recoveries())
          .filter(item => item.recordId === note?.id)
          .map(item => ({ href: '/recovery/' + item.id }));
        const projectedHeads = note && vault.projectedHeads(note.id);
        const folders = await vault.folders();
        return json(response, { notes, note, sources, records: vault.list(), rkeRecord, recoveries, scanError, projectedHeads, folders });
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
      }
      let file = staticFiles.get(pathname);
      if (pathname.startsWith('/assets/')) {
        const name = pathname.slice('/assets/'.length);
        if (assetName.test(name) && (await buildAssets()).includes(name)) file = 'assets/' + name;
      }
      const bytes = file && await readFile(join(dist, file)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!bytes) {
        response.writeHead(404);
        return response.end();
      }
      if (pathname === '/' || pathname === '/sw.js') response.setHeader('Cache-Control', 'no-cache');
      response.writeHead(200, { 'Content-Type': types[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' });
      response.end(bytes);
    } catch (error) {
      response.destroy(error);
    }
  });
  http.on('upgrade', (request, socket, head) => {
    if (hosted || request.url !== '/repo' || request.headers.host !== new URL(origin).host ||
      (request.headers.origin && request.headers.origin !== origin)) return socket.destroy();
    sockets.handleUpgrade(request, socket, head, client => sockets.emit('connection', client, request));
  });
  await new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, bind, resolve);
  });
  origin = publicOrigin?.origin ?? 'http://127.0.0.1:' + http.address().port;
  const timer = vault && pollMs > 0 ? setInterval(tick, pollMs) : undefined;
  const intake = hosted?.extractor ? startIntake(vault, hosted.accounts.bootstrapId, hosted.extractor,
    { interval: hosted.intakeInterval }) : localExtractor && startIntake(vault, undefined, localExtractor, { discoverFiles: false });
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
      await intake?.close();
      await scanning;
      for (const client of sockets.clients) client.terminate();
      await repo.shutdown();
      await new Promise(resolve => http.close(resolve));
    }
  };
}
