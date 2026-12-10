import { z } from 'zod';
import { serveMcp } from './mcp.mjs';
import { kind, recordId, savedViews, workspaceApi } from './workspace-api.mjs';
import { MAX_DATA_BYTES, MAX_RAW_BYTES } from './vault.mjs';

const maxJson = MAX_DATA_BYTES * 6 + 2048;
const maxSnapshot = 16 * 1024 * 1024;
const maxUpload = Math.ceil(MAX_RAW_BYTES / 3) * 4 + 8192;
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function json(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}
async function buffer(request, limit, mime) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== mime) {
    throw new HttpError(415, 'Unsupported content type');
  }
  if (Number(request.headers['content-length']) > limit) throw new HttpError(413, 'Request too large');
  const chunks = [];
  let total = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) throw new HttpError(413, 'Request too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function input(request, limit = maxJson) {
  const bytes = await buffer(request, limit, 'application/json');
  try { return JSON.parse(bytes); } catch { throw new HttpError(400, 'Invalid JSON'); }
}
const recordPath = /^\/api\/records\/([a-f0-9-]{36})(?:\/(move|share|link|restore|snapshot|extract|download|history))?$/;
const downloadPath = /^\/records\/([a-f0-9-]{36})$/;
const recoveryPath = /^\/recovery\/([a-f0-9-]{36})$/;
const featurePath = /^\/api\/records\/([a-f0-9-]{36})\/(rename|delete|restore-deleted|review|extract|images(?:\/[1-9]\d{0,2}(?:\/ocr)?)?|export\/(?:docx|pdf))$/;

function download(response, file, inline = false) {
  const filename = encodeURIComponent(file.name ?? 'image' + file.extension).replace(/[!'()*]/g, '%27');
  response.writeHead(200, { 'Content-Type': file.mime, 'Cache-Control': 'no-store',
    'Content-Security-Policy': 'sandbox', 'Content-Disposition': inline ? 'inline' : "attachment; filename*=UTF-8''" + filename });
  response.end(file.bytes);
}

export async function serveFeatureAction(request, response, path, api, params) {
  const { method } = request;
  const match = featurePath.exec(path);
  if (path === '/api/deleted' && method === 'GET') json(response, { notes: api.deleted() });
  else if (!match) return false;
  else {
    const [, id, action] = match;
    const [route, value, command] = action.split('/');
    if (route === 'rename' && method === 'POST') json(response, await api.rename(id, await input(request, 8192)));
    else if (route === 'delete' && method === 'POST') json(response, await api.deleteNote(id));
    else if (route === 'restore-deleted' && method === 'POST') json(response, await api.restoreDeleted(id));
    else if (route === 'review' && method === 'GET') json(response, await api.review(id));
    else if (route === 'review' && method === 'POST') json(response, await api.markReviewed(id, await input(request, 8192)));
    else if (route === 'extract' && method === 'POST') json(response, await api.retryIntake(id), 202);
    else if (route === 'images' && !value && method === 'GET') json(response, { images: api.images(id) });
    else if (route === 'images' && command === 'ocr' && method === 'POST') json(response, await api.extractImage(id, value));
    else if (route === 'images' && value && !command && method === 'GET') {
      download(response, await api.image(id, value, params?.get('note') ?? undefined), true);
    }
    else if (route === 'export' && method === 'GET') download(response, await api.export(id, value));
    else throw new HttpError(405, 'Method not allowed');
  }
  return true;
}

export function hostedHttp({ vault, accounts, origin, mcpEnabled, extractor, oauth, google }) {
  return async (request, response, url, scanError) => {
    const path = url.pathname;
    const method = request.method;
    if (method === 'GET' && path === '/healthz') { json(response, { status: 'ok' }); return true; }
    if (google && await google.handle(request, response, url)) return true;
    if (oauth && await oauth.handle(request, response, url)) return true;
    const downloads = downloadPath.exec(path);
    const recovery = recoveryPath.exec(path);
    const isMcp = path === '/mcp';
    if (!(path.startsWith('/api/') || path === '/workspace.json' || ['/capture', '/move', '/restore-file'].includes(path) ||
        isMcp || downloads || recovery)) return false;

    try {
      if (isMcp && !mcpEnabled) throw new HttpError(404, 'Not found');
      const bearer = Boolean(request.headers.authorization);
      if ((!bearer && !isMcp && method !== 'GET' && request.headers.origin !== origin) ||
          (request.headers.origin && request.headers.origin !== origin)) throw new HttpError(403, 'Origin mismatch');
      if (method === 'POST' && path === '/api/login') {
        if (google) throw new HttpError(403, 'Sign in with Google');
        const login = await accounts.login(await input(request, 8192), request.socket.remoteAddress);
        if (!login) throw new HttpError(401, 'Invalid credentials or too many attempts');
        response.setHeader('Set-Cookie', accounts.cookie(login.token));
        json(response, login.user);
        return true;
      }
      const user = accounts.authenticate(request, { bearerOnly: isMcp, googleOnly: Boolean(google) }) ??
        (oauth && (isMcp || google && path.startsWith('/api/')) ? await oauth.authenticate(request.headers.authorization) : undefined);
      if (!user) {
        if (isMcp || oauth && google && path.startsWith('/api/')) response.setHeader('WWW-Authenticate', oauth?.challenge ?? 'Bearer');
        if (path === '/workspace.json' && google) {
          json(response, { googleSignIn: true }, 401);
          return true;
        }
        throw new HttpError(401, 'Sign in to the workspace');
      }
      if (request.headers['x-workspace-user'] && request.headers['x-workspace-user'] !== user.id) {
        throw new HttpError(401, 'The signed-in account changed');
      }
      if (path === '/api/password' && method === 'POST') {
        if (bearer || !user.mustChangePassword) throw new HttpError(403, 'Password setup requires a first-run browser session');
        const result = await accounts.changeBootstrapPassword(request, await input(request, 8192));
        if (!result) throw new HttpError(401, 'Sign in again to continue');
        response.setHeader('Set-Cookie', accounts.cookie(result.token));
        json(response, result.user);
        return true;
      }
      if (user.mustChangePassword && !(path === '/api/session' && method === 'GET') &&
          !(path === '/api/logout' && method === 'POST')) {
        json(response, { error: 'Change the default password to continue', passwordChangeRequired: true }, 403);
        return true;
      }
      const api = workspaceApi(vault, user, { accounts, intake: Boolean(extractor), extractor });
      const record = recordPath.exec(path);
      const id = record?.[1];
      const action = record?.[2];

      if (isMcp) await serveMcp(request, response, { api, authorized: true });
      else if (await serveFeatureAction(request, response, path, api, url.searchParams)) return true;
      else if (path === '/api/session' && method === 'GET') json(response, { user, mcpEnabled });
      else if (path === '/api/logout' && method === 'POST') {
        if (bearer) throw new HttpError(403, 'Use a browser session to sign out');
        await accounts.logout(request);
        response.setHeader('Set-Cookie', accounts.cookie());
        json(response, { signedOut: true });
      } else if (path === '/api/users' && method === 'GET') json(response, { users: accounts.members() });
      else if (path === '/api/users' && method === 'POST') {
        if (!user.admin) throw new HttpError(403, 'Administrator access required');
        json(response, await accounts.create(user, await input(request, 8192), Boolean(google)), 201);
      } else if (path === '/api/token' && method === 'POST') {
        if (bearer) throw new HttpError(403, 'Use a browser session to issue a token');
        json(response, await accounts.issueToken(user), 201);
      } else if (path === '/api/views' && method === 'GET') json(response, { views: accounts.views(user) });
      else if (path === '/api/views' && method === 'PUT') {
        json(response, { views: await accounts.writeViews(user, savedViews.parse((await input(request, 128 * 1024)).views)) });
      } else if (path === '/api/views' && ['POST', 'DELETE'].includes(method)) {
        const value = await input(request, 8192);
        const view = method === 'DELETE' ? z.string().trim().min(1).max(60).parse(value.name) : savedViews.parse([value.view])[0];
        json(response, { views: await accounts.changeView(user, view, method === 'DELETE') });
      } else if (path === '/workspace.json' && method === 'GET') {
        const records = api.list();
        const notes = records.filter(item => item.kind === 'knowledge');
        const requested = url.searchParams.get('id');
        const note = requested ? records.find(item => item.id === requested && item.url) : notes[0];
        const sources = (note?.links ?? []).map(link => records.find(record => record.id === link)).filter(Boolean);
        const recoveries = note?.editable ? (await vault.recoveries()).filter(item => item.recordId === note.id)
          .map(item => ({ href: '/recovery/' + item.id })) : [];
        json(response, { user, mcpEnabled, googleSignIn: Boolean(google), googleAdminsManaged: accounts.googleAdminsManaged,
          notes, note, sources, records, recoveries, scanError,
          projectedHeads: note && vault.projectedHeads(note.id), folders: await api.folders(), views: accounts.views(user) });
      } else if (path === '/api/folders' && method === 'GET') json(response, { folders: await api.folders() });
      else if (path === '/api/folders' && ['POST', 'DELETE'].includes(method)) {
        const { folder } = z.object({ folder: z.string() }).parse(await input(request, 8192));
        json(response, await (method === 'POST' ? api.createFolder(folder) : api.deleteFolder(folder)));
      } else if (path === '/api/search' && method === 'GET') {
        json(response, await api.search(Object.fromEntries(url.searchParams)));
      } else if (path === '/api/records' && method === 'GET') {
        json(response, { records: api.list(kind.optional().parse(url.searchParams.get('kind') ?? undefined)) });
      } else if (['/api/records', '/capture'].includes(path) && method === 'POST') {
        json(response, await api.capture(await input(request)), 201);
      } else if (path === '/api/sources' && method === 'POST') {
        json(response, await api.upload(await input(request, maxUpload)), 201);
      } else if (path === '/move' && method === 'POST') {
        const { id, ...value } = await input(request, 8192);
        json(response, await api.move(id, value));
      } else if (path === '/restore-file' && method === 'POST') {
        json(response, await api.restore((await input(request, 8192)).id));
      } else if (action === 'snapshot' && ['GET', 'POST'].includes(method)) {
        if (method === 'POST' && !api.record(id).editable) throw new HttpError(404, 'Record not found');
        const incoming = method === 'POST' ? await buffer(request, maxSnapshot, 'application/octet-stream') : undefined;
        const snapshot = await api.snapshot(id, incoming, request.headers['if-none-match']);
        const headers = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', ETag: snapshot.etag };
        response.writeHead(snapshot.bytes ? 200 : 304, headers);
        response.end(snapshot.bytes);
      } else if ((downloads || action === 'download') && method === 'GET') {
        const fileId = downloads?.[1] ?? id;
        const record = api.record(fileId);
        if (record.kind === 'knowledge') throw new HttpError(404, 'File not found');
        const file = record.url ? { name: record.title + '.md', bytes: Buffer.from((await api.read(fileId)).markdown) } : await api.bytes(fileId);
        const filename = encodeURIComponent(file.name).replace(/[!'()*]/g, '%27');
        response.writeHead(200, { 'Content-Type': file.mime ?? 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': 'sandbox', 'Content-Disposition': "attachment; filename*=UTF-8''" + filename });
        response.end(file.bytes);
      } else if (recovery && method === 'GET') {
        const version = (await vault.recoveries()).find(item => item.id === recovery[1]);
        if (!version) throw new HttpError(404, 'Recovery not found');
        vault.get(version.recordId, user.id);
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(version.bytes);
      } else if (id && !action && method === 'GET') {
        const heads = url.searchParams.getAll('revision');
        json(response, await api.read(id, heads.length ? heads : undefined));
      } else if (action === 'history' && method === 'GET') {
        json(response, await api.history(id, Object.fromEntries(url.searchParams)));
      } else if (action === 'history' && method === 'POST') {
        json(response, await api.restoreRevision(id, (await input(request, 16384)).revision));
      }
      else if (id && !action && method === 'PATCH') json(response, await api.edit(id, await input(request)));
      else if (action === 'move' && method === 'POST') json(response, await api.move(id, await input(request, 8192)));
      else if (action === 'share' && method === 'PUT') json(response, await api.share(id, await input(request, 16384)));
      else if (action === 'link' && method === 'POST') {
        json(response, await api.link(id, recordId.parse((await input(request, 8192)).to)));
      } else if (action === 'restore' && method === 'POST') json(response, await api.restore(id));
      else throw new HttpError(404, 'Not found');
    } catch (error) {
      if (!response.headersSent) json(response, {
        error: error instanceof z.ZodError ? 'Check the submitted fields.' :
          error.code === 'EEXIST' ? 'That destination already exists.' :
          error.name === 'Error' && error.code ? 'The workspace could not complete this operation.' : error.message
      }, error.status ?? (error.message === 'Record not found' ? 404 : 400));
    }
    return true;
  };
}
